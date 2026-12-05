import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiffHunk, DiffLine, DiffScope, DiffSummary, FileDiff } from '../../../../shared/git';
import { host } from '../../../lib/host';
import { contextLines, type FileState } from './rows';

/**
 * The diff of one scope: the list of changed files, then each file's hunks,
 * read a few at a time in the order they are shown. A file past the size the
 * viewer reads on its own waits for the person to ask. When the working tree
 * changes the same files are read again and what is on screen stays until the
 * new answer is in.
 */

/** A file with more changed lines than this is not read until asked for. */
const AUTO_FILE = 8000;
/** Changed lines read without being asked, over the whole diff. */
const AUTO_TOTAL = 30_000;
const CONCURRENCY = 4;

export interface DiffEntry {
  readonly state: FileState;
  readonly diff: FileDiff | null;
  readonly expanded: ReadonlyMap<number, readonly DiffLine[]>;
}

export interface DiffData {
  readonly summary: DiffSummary | null;
  /** The first answer has not arrived yet. */
  readonly loading: boolean;
  /** The code of the error that kept the list from being read. */
  readonly error: string | null;
  readonly entries: ReadonlyMap<string, DiffEntry>;
  /** Reads a file that was waiting, or failed. */
  load(path: string): void;
  /** Shows the unchanged lines above a hunk. Resolves false when they could not be read. */
  expand(path: string, hunkIndex: number): Promise<boolean>;
  reload(): void;
}

const NONE: ReadonlyMap<number, readonly DiffLine[]> = new Map();
const EMPTY: ReadonlyMap<string, DiffEntry> = new Map();

function sameHunks(a: readonly DiffHunk[], b: readonly DiffHunk[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    const left = a[index] as DiffHunk;
    const right = b[index] as DiffHunk;
    if (left.header !== right.header || left.lines.length !== right.lines.length) return false;
    for (let line = 0; line < left.lines.length; line++) {
      const x = left.lines[line] as DiffLine;
      const y = right.lines[line] as DiffLine;
      if (x.kind !== y.kind || x.text !== y.text) return false;
    }
  }
  return true;
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

interface State {
  readonly summary: DiffSummary | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly entries: ReadonlyMap<string, DiffEntry>;
}

const START: State = { summary: null, loading: false, error: null, entries: EMPTY };

/**
 * `stamp` changes when the compared trees may have changed (the working tree
 * was written): the diff is read again without clearing what is shown.
 * Nothing is read while `active` is false.
 */
export function useDiff(
  folder: string,
  scope: DiffScope | null,
  ignoreWhitespace: boolean,
  stamp: string | number,
  active: boolean,
): DiffData {
  const [state, setState] = useState<State>(START);
  const live = useRef(state);
  live.current = state;
  const generation = useRef(0);
  const forced = useRef(new Set<string>());
  const texts = useRef(new Map<string, Promise<string | null>>());
  const scopeKey = scope === null ? '' : `${JSON.stringify(scope)}|${ignoreWhitespace}`;
  const shownKey = useRef('');
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const read = useCallback(
    (reset: boolean): void => {
      const target = scopeRef.current;
      const gen = ++generation.current;
      texts.current = new Map();
      if (target === null) {
        setState(START);
        return;
      }
      if (reset) {
        forced.current = new Set();
        setState({ summary: null, loading: true, error: null, entries: EMPTY });
      }

      const queue: string[] = [];
      let running = 0;
      let waiting: [string, DiffEntry][] = [];
      let scheduled = false;
      const flush = (): void => {
        scheduled = false;
        if (gen !== generation.current || waiting.length === 0) return;
        const batch = waiting;
        waiting = [];
        setState((previous) => {
          const entries = new Map(previous.entries);
          for (const [path, entry] of batch) entries.set(path, entry);
          return { ...previous, entries };
        });
      };
      const put = (path: string, entry: DiffEntry): void => {
        waiting.push([path, entry]);
        if (scheduled) return;
        scheduled = true;
        // One paint per batch: twenty files arriving together do not lay the diff out twenty times.
        requestAnimationFrame(flush);
      };
      const pump = (): void => {
        while (running < CONCURRENCY && queue.length > 0) {
          const path = queue.shift() as string;
          running++;
          host
            .call(
              'git.fileDiff',
              {
                folder,
                scope: target,
                path,
                force: forced.current.has(path),
                context: null,
                ignoreWhitespace,
              },
              { timeoutMs: 60_000 },
            )
            .then((diff) => {
              if (gen !== generation.current) return;
              const old = live.current.entries.get(path);
              // The same lines as before: the rows, their colors and what was expanded all stay.
              if (old?.diff != null && !diff.tooLarge && sameHunks(old.diff.hunks, diff.hunks)) {
                if (old.state !== 'loaded') put(path, { ...old, state: 'loaded' });
                return;
              }
              put(path, { state: 'loaded', diff, expanded: NONE });
            })
            .catch(() => {
              if (gen !== generation.current) return;
              const old = live.current.entries.get(path);
              put(path, {
                state: 'failed',
                diff: old?.diff ?? null,
                expanded: old?.expanded ?? NONE,
              });
            })
            .finally(() => {
              running--;
              if (gen === generation.current) pump();
            });
        }
      };

      host
        .call('git.diff', { folder, scope: target }, { timeoutMs: 60_000 })
        .then((summary) => {
          if (gen !== generation.current) return;
          const previous = live.current.entries;
          const entries = new Map<string, DiffEntry>();
          let budget = AUTO_TOTAL;
          for (const file of summary.files) {
            const old = reset ? undefined : previous.get(file.path);
            if (file.binary) {
              entries.set(file.path, { state: 'loaded', diff: null, expanded: NONE });
              continue;
            }
            const lines = (file.added ?? 0) + (file.removed ?? 0);
            const auto = forced.current.has(file.path) || (lines <= AUTO_FILE && lines <= budget);
            if (auto) {
              budget -= lines;
              queue.push(file.path);
              entries.set(
                file.path,
                old?.diff != null ? old : { state: 'loading', diff: null, expanded: NONE },
              );
            } else {
              entries.set(
                file.path,
                old?.diff != null ? old : { state: 'deferred', diff: null, expanded: NONE },
              );
            }
          }
          setState({ summary, loading: false, error: null, entries });
          pump();
        })
        .catch((error: unknown) => {
          if (gen !== generation.current) return;
          setState((current) => ({
            summary: reset ? null : current.summary,
            loading: false,
            error: codeOf(error),
            entries: reset ? EMPTY : current.entries,
          }));
        });
    },
    [folder, ignoreWhitespace],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` is the signal to read again
  useEffect(() => {
    if (!active) return;
    const reset = shownKey.current !== scopeKey;
    shownKey.current = scopeKey;
    read(reset);
  }, [active, scopeKey, stamp, read]);

  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  const load = useCallback(
    (path: string): void => {
      const target = scopeRef.current;
      if (target === null) return;
      const gen = generation.current;
      forced.current.add(path);
      const patch = (entry: DiffEntry): void => {
        if (gen !== generation.current) return;
        setState((previous) => ({
          ...previous,
          entries: new Map(previous.entries).set(path, entry),
        }));
      };
      patch({ state: 'loading', diff: null, expanded: NONE });
      host
        .call(
          'git.fileDiff',
          { folder, scope: target, path, force: true, context: null, ignoreWhitespace },
          { timeoutMs: 120_000 },
        )
        .then((diff) => patch({ state: 'loaded', diff, expanded: NONE }))
        .catch(() => patch({ state: 'failed', diff: null, expanded: NONE }));
    },
    [folder, ignoreWhitespace],
  );

  const expand = useCallback(
    async (path: string, hunkIndex: number): Promise<boolean> => {
      const gen = generation.current;
      const { summary, entries } = live.current;
      const entry = entries.get(path);
      const hunk = entry?.diff?.hunks[hunkIndex];
      if (summary === null || entry === undefined || entry.diff === null || hunk === undefined) {
        return false;
      }
      let text = texts.current.get(path);
      if (text === undefined) {
        text = host
          .call('git.fileContent', { folder, ref: summary.to, path, force: false })
          .then((content) => content.text)
          .catch(() => null);
        texts.current.set(path, text);
      }
      const content = await text;
      if (gen !== generation.current) return true;
      if (content === null) {
        texts.current.delete(path);
        return false;
      }
      // A side with no lines names the line the change sits after.
      const newBefore = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1;
      const oldBefore = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
      const previous = entry.diff.hunks[hunkIndex - 1];
      const from =
        previous === undefined
          ? 1
          : (previous.newLines === 0
              ? previous.newStart
              : previous.newStart + previous.newLines - 1) + 1;
      const lines = contextLines(content, from, newBefore, oldBefore - newBefore);
      setState((current) => {
        const now = current.entries.get(path);
        if (now === undefined || now.diff !== entry.diff) return current;
        const expanded = new Map(now.expanded).set(hunkIndex, lines);
        return { ...current, entries: new Map(current.entries).set(path, { ...now, expanded }) };
      });
      return true;
    },
    [folder],
  );

  const reload = useCallback(() => read(false), [read]);

  return {
    summary: state.summary,
    loading: state.loading,
    error: state.error,
    entries: state.entries,
    load,
    expand,
    reload,
  };
}
