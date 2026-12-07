/**
 * New versions of the installed coding tools: checked where each was installed from, shown on
 * its Accounts card, and updated, when the person asks, by the tool's own update command in a
 * terminal they can watch. Nothing is contacted while `toolUpdates.check` is off. How each tool
 * is checked and updated: `plans.ts`; when: `checker.ts`.
 */
import { RpcError } from '../../shared/rpc/errors';
import type { ProviderStatus } from '../../shared/sessions';
import type { ToolUpdatesState } from '../../shared/toolUpdates';
import type { Database } from '../kernel/database';
import { defineDomain } from '../kernel/domain';
import type { TerminalService } from '../terminal/service';
import { type AnnouncedStore, ToolUpdatesChecker, type UpdateRun } from './checker';
import { readLatest } from './feeds';
import { planFor } from './plans';
import { toolUpdatesHostStrings } from './strings';
import { standInOf, standInPlan, standInVersion } from './test-hooks';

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

/**
 * The tool's own command, typed as the person would type it: no line of the app's around it.
 * When the shell says it ended (its prompt reports the exit code), the shell is ended too, so
 * no shell is left running, and what it printed stays to be read until it is closed.
 */
async function runInTerminal(
  terminal: TerminalService,
  title: string,
  owner: string,
  command: string,
  noShell: string,
): Promise<UpdateRun> {
  const { shells } = await terminal.shells();
  const shell =
    shells.find((item) => item.id === 'pwsh') ?? shells.find((item) => item.id === 'powershell');
  if (shell === undefined) throw new Error(noShell);
  let resolveEnd: (code: number | null) => void = () => undefined;
  const ended = new Promise<number | null>((resolve) => {
    resolveEnd = resolve;
  });
  let id: string | null = null;
  const early: [string, number | null][] = [];
  const offEnd = terminal.onChange((info) => {
    if (id === null || info.id !== id || info.lastCommand === null) return;
    offEnd();
    off();
    resolveEnd(info.lastCommand.exitCode);
    void terminal.kill(info.id).catch(() => undefined);
  });
  const off = terminal.onExit((sessionId, exitCode) => {
    if (id === null) early.push([sessionId, exitCode]);
    else if (sessionId === id) {
      off();
      offEnd();
      resolveEnd(exitCode);
    }
  });
  try {
    const info = await terminal.create({
      shellId: shell.id,
      command,
      title,
      owner,
      cols: 100,
      rows: 12,
    });
    id = info.id;
    const before = early.find(([sessionId]) => sessionId === info.id);
    if (before !== undefined) {
      off();
      offEnd();
      resolveEnd(before[1]);
    }
    return { terminalId: info.id, ended };
  } catch (error) {
    off();
    offEnd();
    throw error;
  }
}

export default defineDomain('toolUpdates', {
  migrations: toolUpdatesMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const terminal = ctx.service('terminal');
    const words = () => toolUpdatesHostStrings[ctx.settings.get('general.language')];
    const standIn = standInOf(process.env.COMPLOT_TEST_TOOL_UPDATES, ctx.log);
    const isStandIn = (provider: ProviderStatus) => standIn?.providerId === provider.id;

    const checker = new ToolUpdatesChecker({
      providers: () => sessions.providers(),
      refresh: () => sessions.refreshProviders(),
      plan: (provider) =>
        standIn !== null && isStandIn(provider) ? standInPlan(standIn) : planFor(provider),
      installed: (provider) =>
        standIn !== null && isStandIn(provider)
          ? standInVersion(standIn)
          : Promise.resolve(provider.version),
      latest: (plan, signal) => readLatest(plan.feed, (url, init) => fetch(url, init), signal),
      enabled: () => ctx.settings.get('toolUpdates.check'),
      announced: announcedStore(ctx.db),
      run: (provider, command) =>
        runInTerminal(
          terminal,
          words().terminalTitle(provider.name),
          `toolUpdates:${provider.id}`,
          command,
          words().noPowerShell,
        ),
      close: (terminalId) => terminal.close(terminalId),
      emit: (state: ToolUpdatesState) => ctx.emit('changed', state),
      log: ctx.log,
      ...(standIn?.delayMs === undefined ? {} : { startDelayMs: standIn.delayMs }),
    });

    const off = ctx.settings.subscribe((change) => {
      if (change.key === 'toolUpdates.check') checker.switched();
    });
    ctx.onShutdown(() => {
      off();
      checker.stop();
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
      update: async (params) => {
        try {
          return await checker.update(providerIdOf(params));
        } catch (error) {
          if (error instanceof RpcError) throw error;
          throw new RpcError('toolUpdates.cannot_update', String((error as Error).message));
        }
      },
      dismiss: (params) => checker.dismiss(providerIdOf(params)),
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
