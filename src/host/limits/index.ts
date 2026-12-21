/**
 * The limits domain: what the app offers when a tool stops on its plan's
 * limit. `continueAt` keeps a continuation for the reset (see
 * `continuations.ts`); `moveThread` lets a Code thread go on in place with
 * another tool or model (see `move.ts`); `handOff` starts the same work in a
 * new thread on another installed tool with a brief assembled from the thread
 * (see `brief.ts`). None ever runs unless the person asked for exactly that.
 */
import type { Continuation, HandOffReason } from '../../shared/limits';
import { RpcError } from '../../shared/rpc/errors';
import type { Database } from '../kernel/database';
import { defineDomain } from '../kernel/domain';
import { buildBrief, readItems, toolName } from './brief';
import { type ContinuationStore, Continuations } from './continuations';
import { handOff } from './handoff';
import { moveThread } from './move';
import { limitsStrings } from './strings';

export const limitsMigrations = [
  {
    name: 'create-limits-continuations',
    up: `
      CREATE TABLE limits_continuations (
        thread_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        queued_id TEXT,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `,
  },
];

interface Row {
  thread_id: string;
  provider_id: string;
  at: number;
  queued_id: string | null;
  text: string;
  created_at: number;
}

export function sqliteStore(db: Database): ContinuationStore {
  const all = db.prepare('SELECT * FROM limits_continuations ORDER BY at');
  const put = db.prepare(
    `INSERT INTO limits_continuations (thread_id, provider_id, at, queued_id, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id) DO UPDATE SET provider_id = excluded.provider_id, at = excluded.at,
       queued_id = excluded.queued_id, text = excluded.text, created_at = excluded.created_at`,
  );
  const remove = db.prepare('DELETE FROM limits_continuations WHERE thread_id = ?');
  return {
    all: () =>
      (all.all() as unknown as Row[]).map((row) => ({
        threadId: row.thread_id,
        providerId: row.provider_id,
        at: Number(row.at),
        queuedId: row.queued_id,
        text: row.text,
        createdAt: Number(row.created_at),
      })),
    put: (entry) => {
      put.run(
        entry.threadId,
        entry.providerId,
        entry.at,
        entry.queuedId,
        entry.text,
        entry.createdAt,
      );
    },
    remove: (threadId) => {
      remove.run(threadId);
    },
  };
}

function str(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > 256) {
    throw new RpcError('invalid_params', `${name} must be an id`);
  }
  return value;
}

/** An option id, or `null` when it is left out. */
function optional(value: unknown, name: string): string | null {
  return value === undefined || value === null ? null : str(value, name);
}

function reasonOf(value: unknown): HandOffReason {
  if (value === undefined || value === null || value === 'limit') return 'limit';
  if (value === 'switch') return 'switch';
  throw new RpcError('invalid_params', 'reason must be limit or switch');
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    throw new RpcError('invalid_params', 'Expected an object');
  }
  return value as Record<string, unknown>;
}

export default defineDomain('limits', {
  migrations: limitsMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const words = () => limitsStrings[ctx.settings.get('general.language')];
    let stopped = false;
    const continuations = new Continuations({
      store: sqliteStore(ctx.db),
      sessions,
      text: () => words().continueText,
      words,
      onChange: (list) => {
        if (!stopped) ctx.emit('changed', list);
      },
      onRan: (run) => {
        if (stopped) return;
        ctx.emit('ran', run);
        if (!run.ok) {
          const thread = sessions.thread({ id: run.threadId });
          void ctx
            .service('notify')
            .notify({
              kind: 'failed',
              title: thread?.title ?? '',
              body: words().continueFailed(run.error ?? ''),
              target: thread === null ? null : { kind: 'thread', threadId: thread.id },
            })
            .catch(() => undefined);
        }
      },
      log: ctx.log,
    });
    // One that came due while the app was closed starts its tool: once the window shows.
    ctx.afterLaunch(() => continuations.start(), 1500);

    // A thread that is removed or archived takes its continuation with it; so does the person
    // going on by hand before the reset.
    const off = sessions.subscribe((event) => {
      if (event.type === 'threadRemoved') continuations.cancel(event.threadId);
      else if (event.type === 'threadChanged' && event.thread.archivedAt !== null) {
        continuations.cancel(event.thread.id);
      } else if (event.type === 'turnEnded') continuations.turnEnded(event.outcome.threadId);
    });
    ctx.onShutdown(() => {
      stopped = true;
      off();
      continuations.stop();
    });

    const brief = async (threadId: string): Promise<string> => {
      const thread = sessions.thread({ id: threadId });
      if (thread === null) throw new RpcError('limits.no_thread', 'That thread does not exist');
      return buildBrief({
        thread,
        items: readItems(sessions, threadId),
        from: await toolName(sessions, thread.providerId, words()),
        words: words(),
      });
    };

    return {
      continuations: (): readonly Continuation[] => continuations.list(),
      continueAt: (params) => {
        const p = record(params);
        const at = p.at;
        if (typeof at !== 'number') throw new RpcError('invalid_params', 'at must be a time');
        return continuations.schedule(str(p.threadId, 'threadId'), at);
      },
      cancel: (params) => {
        continuations.cancel(str(record(params).threadId, 'threadId'));
      },
      brief: (params) => brief(str(record(params).threadId, 'threadId')),
      handOff: (params) => {
        const p = record(params);
        return handOff(
          sessions,
          words(),
          {
            threadId: str(p.threadId, 'threadId'),
            providerId: str(p.providerId, 'providerId'),
            model: optional(p.model, 'model'),
            effort: optional(p.effort, 'effort'),
            reason: reasonOf(p.reason),
          },
          (threadId) => continuations.cancel(threadId),
        );
      },
      // The thread goes on in place: a continuation for the reset of what it ran on is moot.
      moveThread: (params) => {
        const p = record(params);
        return moveThread(
          sessions,
          {
            threadId: str(p.threadId, 'threadId'),
            providerId: str(p.providerId, 'providerId'),
            model: optional(p.model, 'model'),
            effort: optional(p.effort, 'effort'),
          },
          () => ctx.settings.get('composer.modelEfforts'),
          (threadId) => continuations.cancel(threadId),
        );
      },
    };
  },
});
