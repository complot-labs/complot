/**
 * The limits domain: what the app offers when a tool stops on its plan's
 * limit. `continueAt` keeps a continuation for the reset (see
 * `continuations.ts`); `handOff` starts the same work on another installed
 * tool with a brief assembled from the thread (see `brief.ts`). Neither ever
 * runs unless the person asked for exactly that.
 */
import type { Continuation } from '../../shared/limits';
import { RpcError } from '../../shared/rpc/errors';
import type { Item } from '../../shared/sessions';
import type { Database } from '../kernel/database';
import { defineDomain } from '../kernel/domain';
import type { SessionsService } from '../sessions/engine/service';
import { buildBrief } from './brief';
import { type ContinuationStore, Continuations } from './continuations';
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

/** The thread's items, oldest first: up to `pages` pages from the latest backwards. */
export function readItems(
  sessions: Pick<SessionsService, 'items'>,
  threadId: string,
  pages = 5,
): Item[] {
  const out: Item[][] = [];
  let before: number | null = null;
  for (let page = 0; page < pages; page++) {
    const result = sessions.items({ threadId, beforeSeq: before, limit: 200 });
    out.unshift([...result.items]);
    const first = result.items[0];
    if (!result.hasMore || first === undefined) break;
    before = first.seq;
  }
  return out.flat();
}

function str(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > 256) {
    throw new RpcError('invalid_params', `${name} must be an id`);
  }
  return value;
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
    continuations.start();

    // A thread that is removed takes its continuation with it.
    const off = sessions.subscribe((event) => {
      if (event.type === 'threadRemoved') continuations.cancel(event.threadId);
    });
    ctx.onShutdown(() => {
      stopped = true;
      off();
      continuations.stop();
    });

    const providerName = async (providerId: string): Promise<string> => {
      const list = await sessions.providers();
      return list.find((provider) => provider.id === providerId)?.name ?? words().unknownTool;
    };

    const brief = async (threadId: string): Promise<string> => {
      const thread = sessions.thread({ id: threadId });
      if (thread === null) throw new RpcError('limits.no_thread', 'That thread does not exist');
      return buildBrief({
        thread,
        items: readItems(sessions, threadId),
        from: await providerName(thread.providerId),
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
      handOff: async (params) => {
        const p = record(params);
        const threadId = str(p.threadId, 'threadId');
        const providerId = str(p.providerId, 'providerId');
        const source = sessions.thread({ id: threadId });
        if (source === null) throw new RpcError('limits.no_thread', 'That thread does not exist');
        if (source.scope.kind === 'agent') {
          throw new RpcError('limits.agent', "An agent's conversation stays on its own tool");
        }
        if (providerId === source.providerId) {
          throw new RpcError('limits.same_tool', 'Pick another tool');
        }
        if (!sessions.isReady(providerId)) {
          throw new RpcError('limits.not_ready', 'That tool is not ready');
        }
        const text = await brief(threadId);
        const target = await sessions.createThread({
          scope: source.scope,
          cwd: source.cwd,
          providerId,
          controls: {},
          title: source.titleSource === 'placeholder' ? null : source.title,
          instructions: null,
        });
        await sessions.send({ threadId: target.id, text, attachments: [], whenBusy: 'queue' });
        continuations.cancel(threadId);
        try {
          sessions.note(threadId, {
            level: 'info',
            code: 'handedOff',
            text: words().handedOff(await providerName(providerId)),
            resetsAt: null,
            subject: { kind: 'thread', id: target.id },
          });
        } catch {
          // The new thread exists either way.
        }
        return { threadId: target.id };
      },
    };
  },
});
