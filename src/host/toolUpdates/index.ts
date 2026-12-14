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
import type { Database } from '../kernel/database';
import { defineDomain } from '../kernel/domain';
import { type AnnouncedStore, ToolUpdatesChecker } from './checker';
import { readLatest } from './feeds';
import { planFor } from './plans';
import { startUpdate, UPDATE_LIMIT_MS } from './runner';
import { standInPlan, standInsOf, standInVersion } from './test-hooks';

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
];

function announcedStore(db: Database): AnnouncedStore {
  const all = db.prepare('SELECT provider_id, version FROM tool_updates_announced');
  const put = db.prepare(
    `INSERT INTO tool_updates_announced (provider_id, version, at) VALUES (?, ?, ?)
     ON CONFLICT(provider_id) DO UPDATE SET version = excluded.version, at = excluded.at`,
  );
  return {
    all: () =>
      new Map(
        (all.all() as unknown as { provider_id: string; version: string }[]).map((row) => [
          row.provider_id,
          row.version,
        ]),
      ),
    put: (entries) => {
      const at = Date.now();
      for (const [id, version] of entries) put.run(id, version, at);
    },
  };
}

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
      providers: () => sessions.providers(),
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
      announced: announcedStore(ctx.db),
      start: (launch, onProgress) =>
        startUpdate(launch, {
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
      updateAll: () => {
        watchWork();
        return checker.updateAll();
      },
      cancel: (params) => checker.cancel(providerIdOf(params)),
      dismiss: (params) => checker.dismiss(providerIdOf(params)),
      output: (params) => checker.output(providerIdOf(params)),
      announced: (params) => {
        const key = (params as { key?: unknown } | undefined)?.key;
        if (typeof key !== 'string') throw new RpcError('invalid_params', 'key is needed');
        checker.announced(key);
      },
      visible: (params) => {
        const visible = (params as { visible?: unknown } | undefined)?.visible;
        if (typeof visible !== 'boolean') throw new RpcError('invalid_params', 'visible is needed');
        checker.visible(visible);
      },
    };
  },
});
