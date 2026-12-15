/**
 * New versions of the installed coding tools: checked where each was installed from, shown on
 * its Accounts card, and updated, when the person asks, by the tool's own update command run in
 * the background with no window (`runner.ts`), one tool at a time, once the tool's threads and
 * agents have finished. Nothing is contacted while `toolUpdates.check` is off. How each tool is
 * checked and updated: `plans.ts`; when and in which order: `checker.ts`.
 */
import { RpcError } from '../../shared/rpc/errors';
import type { ProviderStatus, Thread } from '../../shared/sessions';
import type { ToolUpdatesState, UpdateHold } from '../../shared/toolUpdates';
import { defineDomain } from '../kernel/domain';
import { ToolUpdatesChecker } from './checker';
import { readLatest } from './feeds';
import { planFor } from './plans';
import { UPDATE_LIMIT_MS } from './runner';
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
      ...(standIns?.delayMs === undefined ? {} : { startDelayMs: standIns.delayMs }),
    });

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
      off();
      offWork?.();
      await checker.stop();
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
      updateMajor: (params) => {
        const providerId = providerIdOf(params);
        watchWork();
        try {
          return checker.updateMajor(providerId);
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
