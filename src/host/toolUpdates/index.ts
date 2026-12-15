/**
 * New versions of the installed coding tools: checked where each was installed from, shown on
 * its Accounts card, and updated, when the person asks, in the background with no window: by
 * npm into the tool's own prefix, by the tool's own update command (`runner.ts`), or by the app's
 * own steps (`steps.ts`, `unpack.ts`, `grok-build.ts`), once the tool's threads and agents
 * have finished. Nothing is contacted while `toolUpdates.check` is off. How each tool is
 * checked and updated: `plans.ts`; when and in which order: `checker.ts`.
 */
import { RpcError } from '../../shared/rpc/errors';
import type { ProviderStatus, Thread } from '../../shared/sessions';
import type { ToolUpdatesState, UpdateHold } from '../../shared/toolUpdates';
import { defineDomain } from '../kernel/domain';
import { ToolUpdatesChecker } from './checker';
import { readLatest } from './feeds';
import { leftover, moveNotes } from './moves';
import { planFor } from './plans';
import { startUpdate, UPDATE_LIMIT_MS, type UpdateProcess } from './runner';
import { standInPlan, standInProviders, standInsOf, standInVersion } from './test-hooks';
import { startLaunch } from './unpack';

export const toolUpdatesMigrations = [
  {
    name: 'create-tool-updates-announced',
    up: `
      CREATE TABLE tool_updates_announced (
        provider_id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        at INTEGER NOT NULL
      );
    `,
  },
  {
    // The rows show at every start while an update exists: nothing remembers who was told.
    name: 'drop-tool-updates-announced',
    up: 'DROP TABLE IF EXISTS tool_updates_announced;',
  },
  {
    // A move between packages while its steps run (`moves.ts`).
    name: 'create-tool-updates-moving',
    up: `
      CREATE TABLE tool_updates_moving (
        provider_id TEXT PRIMARY KEY,
        prefix TEXT NOT NULL,
        from_package TEXT NOT NULL,
        to_package TEXT NOT NULL,
        version TEXT NOT NULL,
        npm TEXT,
        at INTEGER NOT NULL
      );
    `,
  },
];

export default defineDomain('toolUpdates', {
  migrations: toolUpdatesMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const agents = ctx.service('agents');
    const standIns = standInsOf(process.env.COMPLOT_TEST_TOOL_UPDATES, ctx.log);
    const standInOf = (provider: ProviderStatus) =>
      standIns?.tools.find((tool) => tool.providerId === provider.id) ?? null;
    const limitMs = standIns?.limitMs ?? UPDATE_LIMIT_MS;
    const notes = moveNotes(ctx.db);

    /** The tool's threads with a turn that runs or waits for an answer, archived ones too. */
    const working = (providerId: string): UpdateHold | null => {
      const busy = (thread: Thread) =>
        thread.providerId === providerId &&
        (thread.state === 'running' || thread.state === 'waiting');
      const threads = [
        ...sessions.threads({ scope: null, archived: false }),
        ...sessions.threads({ scope: null, archived: true }),
      ].filter(busy);
      if (threads.length === 0) return null;
      const names = new Set<string>();
      const titles: string[] = [];
      for (const thread of threads) {
        const name =
          thread.scope.kind === 'agent' ? (agents.get(thread.scope.agentId)?.name ?? null) : null;
        if (name === null) titles.push(thread.title);
        else names.add(name);
      }
      const byName = (a: string, b: string) => a.localeCompare(b);
      return { threads: titles.sort(byName), agents: [...names].sort(byName) };
    };

    const checker = new ToolUpdatesChecker({
      providers: async () => {
        const loaded = await sessions.providers();
        return [...loaded, ...standInProviders(standIns, loaded)];
      },
      plan: (provider) => {
        const standIn = standInOf(provider);
        return standIn !== null ? standInPlan(standIn) : planFor(provider);
      },
      installed: (provider) => {
        const standIn = standInOf(provider);
        return standIn !== null ? standInVersion(standIn) : Promise.resolve(provider.version);
      },
      latest: (plan, signal) => readLatest(plan.feed, (url, init) => fetch(url, init), signal),
      enabled: () => ctx.settings.get('toolUpdates.check'),
      start: (launch, onProgress) =>
        startLaunch(launch, {
          limitMs,
          onProgress,
          ...(standIns?.questionMs === undefined ? {} : { questionMs: standIns.questionMs }),
        }),
      limitMs,
      working,
      quiet: async (providerId) => {
        if (sessions.quiet !== undefined) return sessions.quiet(providerId);
        return async () => {
          await sessions.refreshProviders();
        };
      },
      busy: (label) => ctx.busy.hold(label),
      emit: (state: ToolUpdatesState) => ctx.emit('changed', state),
      log: ctx.log,
      note: notes,
      ...(standIns?.delayMs === undefined ? {} : { startDelayMs: standIns.delayMs }),
    });

    // A move the app quit in the middle of (the old package gone, the new one not in): the tool
    // is not installed now, so its install runs by itself, in the background, and is read again.
    let stopping = false;
    const resumed: UpdateProcess[] = [];
    for (const note of notes.all()) {
      const install = leftover(note);
      if (install === null) {
        notes.end(note.providerId);
        continue;
      }
      ctx.log.info('tool updates: installing what a move left out', { provider: note.providerId });
      const run = startUpdate(install, { limitMs });
      resumed.push(run);
      void run.ended.then((end) => {
        if (stopping) return;
        notes.end(note.providerId);
        ctx.log.info('tool updates: the move left out ended', {
          provider: note.providerId,
          how: end.how,
          code: end.code,
        });
        void sessions.refreshProviders().catch(() => undefined);
      });
    }

    // An update that waits for the tool's threads and agents starts when they have finished.
    let offWork: (() => void) | null = null;
    const watchWork = (): void => {
      offWork ??= sessions.subscribe((event) => {
        if (event.type === 'threadChanged' || event.type === 'threadRemoved') checker.workChanged();
      });
    };

    const off = ctx.settings.subscribe((change) => {
      if (change.key === 'toolUpdates.check') checker.switched();
    });
    ctx.onShutdown(async () => {
      stopping = true;
      off();
      offWork?.();
      await Promise.all([checker.stop(), ...resumed.map((run) => run.stop())]);
    });

    const providerIdOf = (params: unknown): string => {
      const id = (params as { providerId?: unknown } | undefined)?.providerId;
      if (typeof id !== 'string' || id === '') {
        throw new RpcError('invalid_params', 'providerId is needed');
      }
      return id;
    };

    return {
      state: () => checker.state(),
      check: () => checker.check(),
      update: (params) => {
        const providerId = providerIdOf(params);
        watchWork();
        try {
          return checker.update(providerId);
        } catch (error) {
          throw new RpcError('toolUpdates.cannot_update', String((error as Error).message));
        }
      },
      updateAll: () => {
        watchWork();
        return checker.updateAll();
      },
      cancel: (params) => checker.cancel(providerIdOf(params)),
      dismiss: (params) => checker.dismiss(providerIdOf(params)),
      output: (params) => checker.output(providerIdOf(params)),
      visible: (params) => {
        const visible = (params as { visible?: unknown } | undefined)?.visible;
        if (typeof visible !== 'boolean') throw new RpcError('invalid_params', 'visible is needed');
        checker.visible(visible);
      },
    };
  },
});
