import { existsSync } from 'node:fs';
import { deskPanelId } from '../../shared/desk';
import { serverWords } from '../../shared/expo';
import {
  addressesIn,
  originOf,
  type PreviewOffers,
  type PreviewServerStatus,
  type PreviewState,
  type PreviewTarget,
  portOf,
  readOwnServer,
  readWebProject,
} from '../../shared/preview';
import { atWork } from '../../shared/terminal';
import { defineDomain } from '../kernel/domain';
import type { Migration } from '../kernel/migrations';
import * as v from '../sessions/engine/validate';
import { readFolder } from './folder';
import { keyOf, PreviewFollower, terminalAddresses } from './follower';
import { PageServers } from './pages';
import {
  ancestry,
  type Lineage,
  listeningPorts,
  namedProcesses,
  probe,
  threadPorts,
} from './ports';

/**
 * The preview domain: when a Code thread's turn makes or changes something a
 * browser shows, it finds what to show (a server of the project, a page file,
 * or a web project to start) and says so; the side panel shows it. It starts
 * no server of the project: the one press that does is the person's.
 *
 * It listens to the engine's own events (the items of a turn and its end) and
 * looks only then: nothing is polled. Which process holds a port is read from
 * the system's tables once, at the end of a turn that needs it.
 */

export const previewMigrations: readonly Migration[] = [
  {
    name: 'threads',
    up: `
      CREATE TABLE preview_threads (
        thread_id TEXT PRIMARY KEY,
        closed INTEGER NOT NULL DEFAULT 0,
        target TEXT,
        turn_id TEXT,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
];

const DESK = deskPanelId('');
/** The project whose own panel this is, kept beside its terminals; null for a thread's. */
const projectOfPanel = (threadId: string): string | null =>
  threadId.startsWith(DESK) ? threadId.slice(DESK.length) : null;

/** How long one look at a server waits for its answer. */
const PROBE_MS = 1500;

const text = (value: unknown, max = 4000): string | null =>
  typeof value === 'string' && value !== '' && value.length <= max ? value : null;

/** A target read back from storage; null for anything that is not one. */
export function readTarget(raw: string | null): PreviewTarget | null {
  if (raw === null) return null;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const root = text(value.root);
  if (root === null) return null;
  if (value.kind === 'server') {
    const url = text(value.url);
    return url === null || originOf(url) === null
      ? null
      : { kind: 'server', url, root, refreshes: value.refreshes === true };
  }
  if (value.kind === 'file') {
    const url = text(value.url);
    const path = text(value.path);
    return url === null || path === null ? null : { kind: 'file', url, root, path };
  }
  if (value.kind === 'start') {
    const name = text(value.name, 200);
    const script = text(value.script, 200);
    const command = text(value.command);
    return name === null || script === null || command === null
      ? null
      : { kind: 'start', root, name, script, command };
  }
  return null;
}

export default defineDomain('preview', {
  migrations: previewMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const terminal = ctx.service('terminal');
    const projects = ctx.service('projects');
    const pages = new PageServers();
    const failed = new Set<string>();
    let stopped = false;

    const warn = (what: string, error: unknown): void => {
      if (stopped || failed.has(what)) return;
      failed.add(what);
      ctx.log.warn(`preview: ${what}`, { error: String(error) });
    };

    const rowGet = ctx.db.prepare(
      'SELECT closed, target, turn_id FROM preview_threads WHERE thread_id = ?',
    );
    const rowSet = ctx.db.prepare(
      `INSERT INTO preview_threads (thread_id, closed, target, turn_id, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (thread_id) DO UPDATE SET closed = excluded.closed, target = excluded.target,
         turn_id = excluded.turn_id, updated_at = excluded.updated_at`,
    );
    const rowDrop = ctx.db.prepare('DELETE FROM preview_threads WHERE thread_id = ?');

    const load = (threadId: string): PreviewState => {
      const row = rowGet.get(threadId) as
        | { closed?: unknown; target?: unknown; turn_id?: unknown }
        | undefined;
      return {
        threadId,
        closed: row?.closed === 1,
        target: readTarget(typeof row?.target === 'string' ? row.target : null),
        turnId: typeof row?.turn_id === 'string' ? row.turn_id : null,
      };
    };
    const save = (state: PreviewState): void => {
      if (stopped) return;
      rowSet.run(
        state.threadId,
        state.closed ? 1 : 0,
        state.target === null ? null : JSON.stringify(state.target),
        state.turnId,
        Date.now(),
      );
    };

    const look = (url: string) => probe(url, PROBE_MS);

    const follower = new PreviewFollower({
      thread: (threadId) => {
        const thread = sessions.thread({ id: threadId });
        return thread === null ? null : { cwd: thread.cwd, code: thread.scope.kind !== 'agent' };
      },
      terminals: () => terminal.list(),
      probe: look,
      pageUrl: (root, file) => pages.urlOf(root, file),
      load,
      save,
      emit: (change) => {
        if (!stopped) ctx.emit('changed', change);
      },
      warn,
      note: (fields) => ctx.log.info('preview: a turn ended', { ...fields }),
      // The processes the thread started that listen: in its terminals, or by its tool's commands.
      heldBy: async (asked) => {
        const listening = await listeningPorts();
        if (listening.length === 0 || stopped) return [];
        const table = new Map((await namedProcesses()).map((row) => [row.pid, row]));
        if (table.size === 0 || stopped) return [];
        const all = terminal.list();
        const own = new Set(await pages.ports());
        const lineage: Lineage = {
          ours: new Set(all.filter((info) => info.owner === asked.threadId).map((i) => i.pid)),
          theirs: new Set(all.filter((info) => info.owner !== asked.threadId).map((i) => i.pid)),
          appPid: process.pid,
          toolsStarted: (at) => at >= asked.startedAt - 2000 && asked.alone(at),
        };
        const named = new Set(
          asked.named.map((url) => portOf(url)).filter((port): port is number => port !== null),
        );
        const taken = threadPorts(listening, table, lineage, named, own);
        for (const item of taken) {
          // Program names only: how the process that holds the port was started.
          const chain = ancestry(item.pid, table).map((id) => table.get(id)?.name ?? '?');
          ctx.log.info('preview: a port of the thread', { port: item.port, chain });
        }
        return taken.map((item) => `http://localhost:${item.port}/`);
      },
    });
    const unsubscribe = sessions.subscribe((event) => {
      follower.onEvent(event);
      if (event.type === 'threadRemoved' && !stopped) rowDrop.run(event.threadId);
    });

    // A server the thread's tool started ends with the tool: while one of its pages answers, the
    // tool is not closed for being idle.
    const offBackground = sessions.addBackgroundSource?.(async (threadId) => {
      const { target } = load(threadId);
      return target?.kind === 'server' && (await look(target.url)) !== null;
    });

    ctx.onShutdown(() => {
      stopped = true;
      unsubscribe();
      offBackground?.();
      follower.stop();
      pages.close();
    });

    const threadIdOf = (params: unknown): string => v.id(v.record(params).threadId, 'threadId');
    /** Where a panel works: a Code thread's folder, or the project's beside its terminals. */
    const folderOf = async (threadId: string): Promise<string | null> => {
      const projectId = projectOfPanel(threadId);
      if (projectId !== null) {
        const project = await projects.get(projectId).catch(() => null);
        return project?.path ?? null;
      }
      const thread = sessions.thread({ id: threadId });
      return thread === null || thread.scope.kind === 'agent' ? null : thread.cwd;
    };

    return {
      offers: async (params): Promise<PreviewOffers> => {
        const threadId = threadIdOf(params);
        const cwd = await folderOf(threadId);
        if (cwd === null) return { running: [], start: null };
        const { target } = load(threadId);
        const owner = projectOfPanel(threadId) === null ? threadId : null;
        const known = [
          ...terminalAddresses(terminal.list(), owner, cwd),
          ...(target?.kind === 'server' ? [target.url] : []),
        ];
        const byOrigin = new Map(known.map((url) => [originOf(url) ?? url, url]));
        const urls = [...byOrigin.values()].slice(0, 6);
        const answers = await Promise.all(urls.map((url) => look(url)));
        const running = urls.filter((_, index) => answers[index] === 'page');
        if (running.length > 0) return { running, start: null };
        const files = await readFolder(cwd);
        // The person asks and presses: a script named like a start is offered whatever it runs.
        const project = files === null ? null : (readWebProject(files) ?? readOwnServer(files));
        return {
          running,
          start:
            project === null
              ? null
              : {
                  kind: 'start',
                  root: project.root,
                  name: project.name,
                  script: project.script,
                  command: project.command,
                },
        };
      },
      state: async (params) => {
        const threadId = threadIdOf(params);
        const state = load(threadId);
        const target = state.target;
        if (target?.kind !== 'file') return state;
        // A page file's server lives as long as the app: after a restart it has another port.
        if (!existsSync(target.path)) return { ...state, target: null };
        const url = await pages.urlOf(target.root, target.path);
        if (url === target.url) return state;
        const next: PreviewState = { ...state, target: { ...target, url } };
        save(next);
        return next;
      },
      setClosed: (params) => {
        const threadId = threadIdOf(params);
        const closed = v.bool(v.record(params).closed, 'closed');
        save({ ...load(threadId), closed });
      },
      status: async (params): Promise<PreviewServerStatus> => {
        const p = v.record(params);
        const threadId = threadIdOf(params);
        const sessionId =
          typeof p.sessionId === 'string' && p.sessionId !== '' ? p.sessionId : null;
        // Only a terminal of this thread: another's server is never shown here.
        const own = terminal.list(projectOfPanel(threadId) === null ? threadId : undefined);
        const session =
          sessionId === null ? null : (own.find((info) => info.id === sessionId) ?? null);
        if (session === null) return { state: 'stopped', url: null, words: [] };
        const printed = addressesIn([...session.urls].reverse().join('\n')).map((i) => i.url);
        const answers = await Promise.all(printed.map((url) => look(url)));
        const url = printed.find((_, index) => answers[index] === 'page') ?? null;
        if (url !== null) {
          const state = load(threadId);
          const root = state.target?.root ?? session.cwd;
          const files = await readFolder(root);
          const project = files === null ? null : readWebProject(files);
          const target: PreviewTarget = {
            kind: 'server',
            url,
            root,
            refreshes: project?.refreshes ?? false,
          };
          if (keyOf(state.target) !== keyOf(target)) save({ ...state, target });
          return { state: 'running', url, words: [] };
        }
        return {
          state: atWork(session) ? 'starting' : 'stopped',
          url: null,
          words: serverWords(terminal.recentLines(session.id)),
        };
      },
    };
  },
});
