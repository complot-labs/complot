import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { sameFolder } from '../../shared/paths';
import {
  addressesIn,
  choosePage,
  choosePageFile,
  hasRootPage,
  isExpoFolder,
  isShownFile,
  originOf,
  type PreviewChange,
  type PreviewState,
  type PreviewTarget,
  type PrintedAddress,
} from '../../shared/preview';
import type { Item } from '../../shared/sessions';
import type { TerminalInfo } from '../../shared/terminal';
import type { SessionsEvent } from '../sessions/engine/service';
import { pagesWrittenSince, readFolder, webProjectFor } from './folder';

/**
 * Follows the turns of Code threads and decides, while a turn works and when
 * it ends, what its preview shows. Everything it asks of the world comes in
 * through its options, so the rules are tested without a tool or a window.
 */

export interface FollowerOptions {
  /** A thread's folder, and whether it is a Code thread (an agent's is not). */
  readonly thread: (threadId: string) => { readonly cwd: string; readonly code: boolean } | null;
  readonly terminals: () => readonly TerminalInfo[];
  /** One look at a server's `/`. */
  readonly probe: (url: string) => Promise<'page' | 'other' | null>;
  /** The addresses of ports held by processes the thread started, the newest first. */
  readonly heldBy: (look: HeldLook) => Promise<string[]>;
  /** A page file's address on the app's own loopback server. */
  readonly pageUrl: (root: string, file: string) => Promise<string>;
  readonly load: (threadId: string) => PreviewState;
  readonly save: (state: PreviewState) => void;
  readonly emit: (change: PreviewChange) => void;
  readonly warn: (what: string, error: unknown) => void;
  /** One line for the log: what a turn's end showed, and where its address came from. */
  readonly note?: (fields: Readonly<Record<string, unknown>>) => void;
  readonly now?: () => number;
  readonly wait?: (ms: number) => Promise<void>;
  /** A server that printed its address may take this long to answer. */
  readonly answerWaitMs?: number;
  readonly progressMs?: number;
  readonly endMs?: number;
}

/** What `heldBy` is asked about: whose processes, since when, and which moments were this thread's alone. */
export interface HeldLook {
  readonly threadId: string;
  readonly cwd: string;
  readonly startedAt: number;
  /** Only threads of this folder were working at that moment. */
  readonly alone: (at: number) => boolean;
  /**
   * Addresses the turn named without a server printing them (a command's own
   * text, the answer): a port of one counts when its holder cannot be traced
   * but began in this turn, while this folder alone was worked on.
   */
  readonly named: readonly string[];
}

interface TurnRecord {
  readonly threadId: string;
  turnId: string | null;
  readonly cwd: string;
  readonly startedAt: number;
  /** Addresses the turn's commands printed, newest last. */
  readonly printed: PrintedAddress[];
  /** Addresses the turn named: in a command's text or in its answer. */
  readonly named: string[];
  /** Files the turn's edit steps wrote, absolute. */
  readonly edited: string[];
  filesChanged: number;
  /** What was last said while the turn worked. */
  said: string | null;
  /** What the preview showed when the turn began: the end tells what is new against it. */
  readonly before: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

interface TurnWindow {
  readonly threadId: string;
  readonly cwd: string;
  readonly start: number;
  end: number | null;
}

/** Turns remembered for telling which thread a new process came from. */
const WINDOWS = 64;

/** What a target is, for telling whether it moved. */
export const keyOf = (target: PreviewTarget | null): string | null =>
  target === null
    ? null
    : target.kind === 'start'
      ? `start|${target.root.toLowerCase()}|${target.script}`
      : target.kind === 'file'
        ? `file|${target.path.toLowerCase()}`
        : `server|${originOf(target.url) ?? target.url}`;

/** A path under the folder (the folder itself is not under it). */
export const insideOf =
  (folder: string) =>
  (path: string): boolean => {
    const rel = relative(folder, path);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  };

/** The folder itself or a folder under it. */
const within = (folder: string, path: string): boolean =>
  sameFolder(path, folder) || insideOf(folder)(path);

/**
 * A command's output counts for the thread only when it ran in the thread's
 * folder (or under it): one run elsewhere prints another project's servers.
 */
export function ranInFolder(folder: string, commandCwd: string | null): boolean {
  return within(folder, commandCwd === null ? folder : resolve(folder, commandCwd));
}

/**
 * The addresses the thread's own terminals in its folder printed, the newest first. `threadId`
 * null: every terminal's there (a project's own panel, beside its terminals).
 */
export function terminalAddresses(
  terminals: readonly TerminalInfo[],
  threadId: string | null,
  folder: string,
): string[] {
  return terminals
    .filter(
      (info) =>
        (threadId === null || info.owner === threadId) &&
        info.status === 'running' &&
        within(folder, info.cwd),
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((info) => addressesIn([...info.urls].reverse().join('\n')).map((item) => item.url));
}

export class PreviewFollower {
  readonly #o: FollowerOptions;
  readonly #turns = new Map<string, TurnRecord>();
  readonly #windows: TurnWindow[] = [];
  #stopped = false;

  constructor(options: FollowerOptions) {
    this.#o = options;
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }

  #wait(ms: number): Promise<void> {
    return this.#o.wait?.(ms) ?? new Promise((done) => setTimeout(done, ms));
  }

  stop(): void {
    this.#stopped = true;
    for (const record of this.#turns.values()) {
      if (record.timer !== null) clearTimeout(record.timer);
    }
    this.#turns.clear();
  }

  /** Every engine event goes through here. */
  onEvent(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'threadChanged') {
      if (event.thread.state === 'running') this.#begin(event.thread.id, null);
    } else if (event.type === 'itemsChanged') {
      for (const op of event.ops) {
        if (op.op === 'append') continue;
        if (op.item.kind === 'user' && op.item.turnId !== null) {
          this.#begin(event.threadId, op.item.turnId);
          continue;
        }
        const record = this.#turns.get(event.threadId);
        if (record !== undefined) this.#collect(record, op.item);
      }
    } else if (event.type === 'turnEnded') {
      this.#end(event.outcome.threadId, event.outcome.status, event.outcome.text);
    } else if (event.type === 'threadRemoved') {
      const record = this.#turns.get(event.threadId);
      if (record?.timer != null) clearTimeout(record.timer);
      this.#turns.delete(event.threadId);
    }
  }

  #begin(threadId: string, turnId: string | null): void {
    const known = this.#turns.get(threadId);
    if (known !== undefined) {
      if (turnId !== null && known.turnId === null) known.turnId = turnId;
      return;
    }
    const thread = this.#o.thread(threadId);
    if (thread === null) return;
    const now = this.#now();
    this.#windows.push({ threadId, cwd: thread.cwd, start: now, end: null });
    if (this.#windows.length > WINDOWS) this.#windows.splice(0, this.#windows.length - WINDOWS);
    if (!thread.code) return;
    this.#turns.set(threadId, {
      threadId,
      turnId,
      cwd: thread.cwd,
      startedAt: now,
      printed: [],
      named: [],
      edited: [],
      filesChanged: 0,
      said: null,
      before: keyOf(this.#o.load(threadId).target),
      timer: null,
    });
  }

  #soon(record: TurnRecord): void {
    if (record.timer !== null) return;
    record.timer = setTimeout(() => {
      record.timer = null;
      if (this.#turns.get(record.threadId) === record && !this.#stopped) {
        this.#look(record, 'progress');
      }
    }, this.#o.progressMs ?? 1500);
  }

  #collect(record: TurnRecord, item: Item): void {
    if (item.kind === 'turnEnd') {
      record.filesChanged = item.summary.filesChanged;
      return;
    }
    if (item.kind !== 'tool') return;
    const detail = item.tool.detail;
    if (detail?.type === 'command') {
      if (!ranInFolder(record.cwd, detail.cwd)) return;
      // Recorded: OpenCode 2.6 moves `npm run dev` to a shell of its own and prints only that;
      // the address shows up in the next command (`curl http://localhost:4318/`) and the answer.
      this.#name(record, detail.command);
      let fresh = false;
      for (const address of addressesIn(detail.output)) {
        const at = record.printed.findIndex((known) => known.url === address.url);
        if (at >= 0) record.printed.splice(at, 1);
        else fresh = true;
        record.printed.push(address);
      }
      if (record.printed.length > 20) record.printed.splice(0, record.printed.length - 20);
      if (fresh) this.#soon(record);
    } else if (detail?.type === 'edit' && item.tool.status === 'done') {
      const path = resolve(record.cwd, detail.path);
      if (!insideOf(record.cwd)(path) || record.edited.includes(path)) return;
      if (record.edited.length < 500) record.edited.push(path);
      if (isShownFile(path)) this.#soon(record);
    }
  }

  #name(record: TurnRecord, text: string): void {
    for (const address of addressesIn(text)) {
      if (!record.named.includes(address.url) && record.named.length < 20) {
        record.named.push(address.url);
      }
    }
  }

  #end(threadId: string, status: string, text: string | null): void {
    const now = this.#now();
    for (const window of this.#windows) {
      if (window.threadId === threadId && window.end === null) window.end = now;
    }
    const record = this.#turns.get(threadId);
    if (record === undefined) return;
    this.#turns.delete(threadId);
    if (record.timer !== null) clearTimeout(record.timer);
    this.#name(record, text ?? '');
    record.timer = null;
    if (status === 'cancelled') return;
    setTimeout(() => {
      if (!this.#stopped) this.#look(record, 'end');
    }, this.#o.endMs ?? 400);
  }

  /** The decision of a turn's end, awaited (tests). */
  readonly settled = new Set<Promise<void>>();

  #look(record: TurnRecord, phase: 'progress' | 'end'): void {
    const task = this.#decide(record, phase).catch((error: unknown) =>
      this.#o.warn('a turn could not be read', error),
    );
    this.settled.add(task);
    void task.finally(() => this.settled.delete(task));
  }

  /** Of several addresses (the likeliest first), the first that answers `/` with a page. */
  async #firstPage(urls: readonly string[]): Promise<string | null> {
    const unique = [...new Set(urls)].slice(0, 12);
    if (unique.length === 0) return null;
    const answers = await Promise.all(unique.map((url) => this.#o.probe(url)));
    return choosePage(unique.map((url, index) => ({ url, answer: answers[index] ?? null })));
  }

  /** Only threads of this folder were working at a moment. */
  #alone(record: TurnRecord, at: number): boolean {
    return this.#windows.every(
      (other) =>
        other.threadId === record.threadId ||
        sameFolder(other.cwd, record.cwd) ||
        at < other.start ||
        (other.end !== null && at > other.end + 2000),
    );
  }

  async #decide(record: TurnRecord, phase: 'progress' | 'end'): Promise<void> {
    const { cwd, threadId } = record;
    if (this.#stopped || !existsSync(cwd)) return;
    const files = await readFolder(cwd);
    // The Device tab shows an Expo app.
    if (files === null || isExpoFolder(files)) return;
    const before = this.#o.load(threadId);
    const previous = before.target;
    const inside = insideOf(cwd);
    const written = phase === 'end' ? await pagesWrittenSince(cwd, record.startedAt - 1000) : [];
    const changed = [...new Set([...record.edited, ...written])].filter(inside);
    const changedAny = changed.length > 0 || record.filesChanged > 0;
    const shownChange =
      changed.some((path) => isShownFile(relative(cwd, path))) ||
      (changed.length === 0 && record.filesChanged > 0);
    const project = await webProjectFor(cwd, changed);
    if (this.#stopped) return;

    const printedNow = [...record.printed].reverse().map((item) => item.url);
    const named = record.named.filter((url) => !printedNow.includes(url));
    const shown = previous?.kind === 'server' ? [previous.url] : [];
    const fromTerminals = terminalAddresses(this.#o.terminals(), threadId, cwd);
    let url = await this.#firstPage([...printedNow, ...fromTerminals, ...shown]);
    let held: string[] = [];
    // A server prints its address a moment before it answers; one already shown may be busy.
    const waitMs = this.#o.answerWaitMs ?? 15_000;
    const deadline = this.#now() + (printedNow.length > 0 ? waitMs : Math.min(waitMs, 3000));
    const again = [...printedNow, ...shown];
    while (url === null && phase === 'end' && again.length > 0 && !this.#stopped) {
      if (this.#now() > deadline) break;
      await this.#wait(1000);
      url = await this.#firstPage(again);
    }
    if (
      url === null &&
      phase === 'end' &&
      !this.#stopped &&
      (project !== null || shownChange || printedNow.length > 0 || named.length > 0)
    ) {
      held = await this.#o
        .heldBy({
          threadId,
          cwd,
          startedAt: record.startedAt,
          alone: (at) => this.#alone(record, at),
          named,
        })
        .catch((error: unknown) => {
          this.#o.warn('the ports could not be read', error);
          return [];
        });
      url = await this.#firstPage(held);
    }
    if (this.#stopped) return;

    let target: PreviewTarget | null = null;
    if (url !== null) {
      const same = previous?.kind === 'server' && originOf(previous.url) === originOf(url);
      target = {
        kind: 'server',
        url: same && previous?.kind === 'server' ? previous.url : url,
        root: project?.root ?? cwd,
        refreshes: project?.refreshes ?? false,
      };
    } else if (project === null) {
      const rel = (path: string): string => relative(cwd, path);
      const keep =
        shownChange && previous?.kind === 'file' && existsSync(previous.path)
          ? rel(previous.path)
          : null;
      const atRoot =
        shownChange && hasRootPage(files.names)
          ? (files.names.find((name) => /^index\.html?$/i.test(name)) ?? null)
          : null;
      const pick = choosePageFile(changed.map(rel)) ?? keep ?? atRoot;
      if (pick !== null) {
        const path = join(cwd, pick);
        const address = await this.#o.pageUrl(cwd, path).catch((error: unknown) => {
          this.#o.warn('a page could not be served', error);
          return null;
        });
        if (address !== null) target = { kind: 'file', url: address, root: cwd, path };
      }
    } else if (phase === 'end' && (changedAny || printedNow.length > 0 || named.length > 0)) {
      // The turn changed the project, or ran its server and the server is gone.
      target = {
        kind: 'start',
        root: project.root,
        name: project.name,
        script: project.script,
        command: project.command,
      };
    }
    if (target === null && phase === 'end') {
      // Nothing new: what was shown stays (a server that stopped is offered to start again).
      target =
        previous?.kind === 'server' && project !== null
          ? {
              kind: 'start',
              root: project.root,
              name: project.name,
              script: project.script,
              command: project.command,
            }
          : previous;
    }
    if (target === null || this.#stopped) return;

    const key = keyOf(target);
    if (phase === 'progress') {
      if (key === record.said || key === keyOf(previous)) return;
      record.said = key;
    }
    const moved = keyOf(previous) !== key;
    // Found while the turn worked, it was there quietly: at the end it is still new.
    const newServer = target.kind === 'server' && key !== record.before;
    // A turn that ran the project's server and lost it offers the start at once.
    const lostServer =
      target.kind === 'start' && moved && (printedNow.length > 0 || named.length > 0);
    const news = phase === 'progress' || newServer || lostServer || (shownChange && changedAny);
    const reload =
      phase === 'end' &&
      shownChange &&
      (target.kind === 'file' || (target.kind === 'server' && !target.refreshes));
    if (phase === 'end') {
      const from =
        url === null
          ? null
          : printedNow.includes(url)
            ? 'printed'
            : fromTerminals.includes(url)
              ? 'terminal'
              : held.includes(url)
                ? 'held'
                : 'shown';
      this.#o.note?.({
        kind: target.kind,
        from,
        news,
        reload,
        printed: printedNow.length,
        held: held.length,
      });
    }
    this.#o.save({ ...before, target, turnId: record.turnId ?? before.turnId });
    this.#o.emit({ threadId, turnId: record.turnId, target, phase, reload, news });
  }
}
