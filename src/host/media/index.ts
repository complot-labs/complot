import { execFile } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type MediaAccess, nameOf } from '../../shared/media';
import { RpcError } from '../../shared/rpc/errors';
import type { Item, Thread } from '../../shared/sessions';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import type { SessionsService } from '../sessions/engine/service';
import { type AccessThread, checkAccess, ThreadReferences } from '../sessions/media/access';
import { mediaRoot } from '../sessions/media/store';

/**
 * The media domain: which files of a conversation the window may show, and
 * what can be done with them (open in the system's app, show in the folder,
 * save a copy). The rule itself is in `sessions/media/access.ts`; this domain
 * keeps, per thread, the paths its items name, and follows new items.
 */

const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const MAX_PATH = 4096;
/** Threads whose named paths are kept in memory. */
const REMEMBERED = 16;
/** Items read per page when a thread's paths are first gathered. */
const PAGE = 500;
/** Items read again when a path is not named yet: an answer still being written names it. */
const RECENT = 60;

type Sessions = Pick<SessionsService, 'thread' | 'items'>;

function params(raw: unknown): { threadId: string; path: string } {
  if (typeof raw !== 'object' || raw === null) {
    throw new RpcError('invalid_params', 'params must be an object');
  }
  const { threadId, path } = raw as Record<string, unknown>;
  if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) {
    throw new RpcError('invalid_params', 'threadId is not a thread id');
  }
  if (typeof path !== 'string' || path.trim() === '' || path.length > MAX_PATH) {
    throw new RpcError('invalid_params', 'path must be a path');
  }
  return { threadId, path };
}

interface Book {
  readonly cwd: string;
  readonly references: ThreadReferences;
}

/** The paths each thread's items name: read once, then followed as items change. */
export class ReferenceBook {
  readonly #sessions: Sessions;
  readonly #books = new Map<string, Book>();

  constructor(sessions: Sessions) {
    this.#sessions = sessions;
  }

  of(threadId: string, cwd: string): ThreadReferences {
    const known = this.#books.get(threadId);
    if (known !== undefined && known.cwd === cwd) {
      this.#books.delete(threadId);
      this.#books.set(threadId, known);
      return known.references;
    }
    const references = new ThreadReferences();
    let before: number | null = null;
    for (;;) {
      const page = this.#sessions.items({ threadId, beforeSeq: before, limit: PAGE });
      for (const item of page.items) references.add(item, cwd);
      const first = page.items[0];
      if (!page.hasMore || first === undefined) break;
      before = first.seq;
    }
    this.#books.set(threadId, { cwd, references });
    while (this.#books.size > REMEMBERED) {
      const oldest = this.#books.keys().next();
      if (oldest.done === true) break;
      this.#books.delete(oldest.value);
    }
    return references;
  }

  /** Reads the latest items again (their text may still be arriving). */
  refresh(threadId: string, cwd: string): ThreadReferences {
    const references = this.of(threadId, cwd);
    const page = this.#sessions.items({ threadId, beforeSeq: null, limit: RECENT });
    for (const item of page.items) references.add(item, cwd);
    return references;
  }

  /** Items of a thread that were added or changed. */
  follow(threadId: string, items: readonly Item[]): void {
    const known = this.#books.get(threadId);
    if (known === undefined) return;
    for (const item of items) known.references.add(item, known.cwd);
  }

  forget(threadId: string): void {
    this.#books.delete(threadId);
  }
}

/**
 * Puts a file on the system clipboard as a file, the way a folder copies one:
 * it pastes into a folder, a mail or a chat as the file itself. The path
 * travels in the environment, never inside the command.
 */
function fileToClipboard(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Set-Clipboard -LiteralPath $env:COMPLOT_CLIPBOARD_FILE',
      ],
      { windowsHide: true, timeout: 15_000, env: { ...process.env, COMPLOT_CLIPBOARD_FILE: path } },
      (error) => (error === null ? resolve() : reject(error)),
    );
  });
}

/** The files attached to the messages that wait in a thread's queue. */
function queuedPaths(queued: Thread['queued'], cwd: string): ThreadReferences {
  const references = new ThreadReferences();
  for (const { attachments } of queued) {
    if (attachments.length === 0) continue;
    references.add(
      { id: '', seq: 0, turnId: null, at: 0, kind: 'user', text: '', attachments },
      cwd,
    );
  }
  return references;
}

/** The thread as the access rule sees it; `null` when there is no such thread. */
export function accessThread(
  sessions: Sessions,
  book: ReferenceBook,
  root: string,
  threadId: string,
): AccessThread | null {
  const thread = sessions.thread({ id: threadId });
  if (thread === null) return null;
  const { cwd } = thread;
  return {
    cwd,
    folders: [join(root, threadId)],
    names: (path) =>
      book.of(threadId, cwd).has(path) ||
      book.refresh(threadId, cwd).has(path) ||
      // What the person attached to a message that still waits its turn is the thread's too.
      queuedPaths(thread.queued, cwd).has(path),
  };
}

export default defineDomain('media', {
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const root = mediaRoot(ctx.dataDir);
    const book = new ReferenceBook(sessions);
    ctx.onShutdown(
      sessions.subscribe((event) => {
        if (event.type === 'itemsChanged') {
          book.follow(
            event.threadId,
            event.ops.flatMap((op) => (op.op === 'append' ? [] : [op.item])),
          );
        } else if (event.type === 'threadRemoved') {
          book.forget(event.threadId);
        }
      }),
    );

    const find = (raw: unknown, viewable: boolean): MediaAccess | null => {
      const { threadId, path } = params(raw);
      const thread = accessThread(sessions, book, root, threadId);
      return thread === null ? null : checkAccess(thread, path, viewable);
    };
    const named = (raw: unknown): MediaAccess => {
      const found = find(raw, false);
      if (found === null) {
        throw new RpcError('media.not_found', 'This file is not part of the conversation');
      }
      return found;
    };
    const os = () => {
      const bridge = parentPortBridge();
      if (bridge === null) throw new RpcError('media.unavailable', 'This needs the app window');
      return bridge;
    };

    return {
      access: (raw) => find(raw, true),
      open: async (raw) => {
        await os().open(named(raw).path);
      },
      reveal: async (raw) => {
        await os().reveal(named(raw).path);
      },
      copyFile: async (raw) => {
        await fileToClipboard(named(raw).path);
      },
      saveCopy: async (raw) => {
        const found = named(raw);
        const pick = os().pickSave;
        if (pick === undefined)
          throw new RpcError('media.unavailable', 'This needs the app window');
        const { name } = raw as { name?: unknown };
        const offered =
          typeof name === 'string' && name.trim() !== '' && name.length <= 200
            ? name
            : nameOf(found.path);
        const target = await pick(offered);
        if (target === null) return null;
        await copyFile(found.path, target);
        return { path: target };
      },
    };
  },
});
