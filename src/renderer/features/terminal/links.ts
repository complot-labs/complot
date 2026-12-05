import type { IBufferLine, ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import type { FileEntry } from '../../../shared/files';
import { host } from '../../lib/host';
import { findPathCandidates } from './paths';

/**
 * File paths printed in a terminal become links: `src/app.ts:12:4`,
 * `C:\work\x.cs(10,5)`, `./notes.md`. Candidates are found in the hovered line
 * and resolved by the files domain against the terminal's current folder; only
 * paths that exist inside an open folder become links. Ctrl+click opens them
 * (a file in the person's editor at the line, a folder in Explorer).
 */

/** The line's text, with the buffer column of every UTF-16 index (wide characters take two cells). */
export function lineText(line: IBufferLine, cols: number): { text: string; columns: number[] } {
  let text = '';
  const columns: number[] = [];
  for (let x = 0; x < Math.min(cols, line.length); x++) {
    const cell = line.getCell(x);
    if (cell === undefined || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    for (let i = 0; i < chars.length; i++) columns.push(x);
    text += chars;
  }
  const trimmed = text.replace(/\s+$/, '');
  return { text: trimmed, columns: columns.slice(0, trimmed.length) };
}

interface Resolved {
  readonly entry: FileEntry;
  readonly line: number | null;
  readonly column: number | null;
}

const CACHE_MS = 10_000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; value: Promise<Resolved | null> }>();

function resolveCached(base: string, path: string): Promise<Resolved | null> {
  const key = `${base}\n${path}`;
  const hit = cache.get(key);
  if (hit !== undefined && performance.now() - hit.at < CACHE_MS) return hit.value;
  const value = host.call('files.resolve', { base, path }).catch(() => null);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: performance.now(), value });
  return value;
}

async function open(target: Resolved): Promise<void> {
  if (target.entry.kind === 'dir') {
    await host.call('files.openDefault', { path: target.entry.path });
    return;
  }
  await host.call('files.open', {
    path: target.entry.path,
    ...(target.line === null ? {} : { line: target.line }),
    ...(target.column === null ? {} : { column: target.column }),
  });
}

export interface PathLinkOptions {
  /** The folder relative paths are resolved against (the shell's current folder). */
  readonly base: () => string | null;
  readonly onError: (error: unknown) => void;
}

export function filePathLinks(term: Terminal, options: PathLinkOptions): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const base = options.base();
      const line = term.buffer.active.getLine(y - 1);
      if (base === null || line === undefined) {
        callback(undefined);
        return;
      }
      const { text, columns } = lineText(line, term.cols);
      const candidates = findPathCandidates(text);
      if (candidates.length === 0) {
        callback(undefined);
        return;
      }
      void Promise.all(candidates.map((candidate) => resolveCached(base, candidate.text))).then(
        (results) => {
          const links: ILink[] = [];
          results.forEach((target, index) => {
            const candidate = candidates[index];
            if (target === null || candidate === undefined) return;
            const first = columns[candidate.start];
            const last = columns[candidate.end - 1];
            if (first === undefined || last === undefined) return;
            links.push({
              range: { start: { x: first + 1, y }, end: { x: last + 1, y } },
              text: candidate.text,
              decorations: { pointerCursor: true, underline: true },
              activate: (event) => {
                if (!event.ctrlKey && !event.metaKey) return;
                open(target).catch(options.onError);
              },
            });
          });
          callback(links.length > 0 ? links : undefined);
        },
      );
    },
  };
}
