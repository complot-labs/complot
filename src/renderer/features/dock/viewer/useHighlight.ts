import { useEffect, useRef, useState } from 'react';
import {
  HIGHLIGHT_LIMIT,
  type HighlightLines,
  type HighlightToken,
  highlight,
  highlighted,
} from '../../thread/highlight';
import { type LineIndex, lineEnd } from './lines';

/** Lines per piece of a file too long to color whole. */
const CHUNK_LINES = 400;
/** Pieces whose colors are kept while the view is mounted. */
const KEPT_CHUNKS = 24;
/** Lines that fly past while scrolling never ask for colors. */
const SETTLE_MS = 80;

interface Colors {
  readonly index: LineIndex;
  readonly language: string;
  /** Lines per piece: the whole file when it is short enough for the highlighter. */
  readonly size: number;
  readonly chunks: Map<number, HighlightLines | null>;
  readonly pending: Set<number>;
}

function chunkText(index: LineIndex, size: number, chunk: number): string {
  const first = chunk * size;
  const last = Math.min(index.count, first + size) - 1;
  return index.text.slice(index.starts[first] as number, lineEnd(index, last));
}

function start(index: LineIndex, language: string): Colors {
  const whole = index.text.length <= HIGHLIGHT_LIMIT;
  const colors: Colors = {
    index,
    language,
    size: whole ? Math.max(1, index.count) : CHUNK_LINES,
    chunks: new Map(),
    pending: new Set(),
  };
  // A file colored before (this tab came back to the front) shows its colors at once.
  if (whole && language !== '') {
    const known = highlighted(language, index.text);
    if (known !== undefined) colors.chunks.set(0, known);
  }
  return colors;
}

/**
 * Syntax colors for the lines on screen, from the thread kit's highlighter.
 * A short file is colored whole. A long one is colored in pieces of
 * {@link CHUNK_LINES} lines, only those in view: a construct that crosses the
 * edge of a piece may be colored wrong there, which is the price of opening a
 * 50,000-line file at once. Returns the tokens of a line (0-based), or null
 * while it is plain.
 */
export function useHighlight(
  index: LineIndex,
  language: string,
  first: number,
  last: number,
): (line: number) => readonly HighlightToken[] | null {
  const colors = useRef<Colors | null>(null);
  if (colors.current?.index !== index || colors.current.language !== language) {
    colors.current = start(index, language);
  }
  const [, setTick] = useState(0);
  const { size } = colors.current;
  const firstChunk = Math.floor(first / size);
  const lastChunk = Math.max(firstChunk, Math.floor(Math.max(first, last - 1) / size));

  useEffect(() => {
    const current = colors.current;
    if (current === null || language === '' || index.count === 0) return;
    const ask = (): void => {
      for (let chunk = firstChunk; chunk <= lastChunk; chunk++) {
        if (current.chunks.has(chunk) || current.pending.has(chunk)) continue;
        current.pending.add(chunk);
        void highlight(language, chunkText(index, current.size, chunk)).then((lines) => {
          current.pending.delete(chunk);
          // The file changed meanwhile: these colors belong to nothing.
          if (colors.current !== current) return;
          current.chunks.set(chunk, lines);
          for (const kept of current.chunks.keys()) {
            if (current.chunks.size <= KEPT_CHUNKS) break;
            if (kept < firstChunk || kept > lastChunk) current.chunks.delete(kept);
          }
          setTick((tick) => tick + 1);
        });
      }
    };
    const timer = setTimeout(ask, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [index, language, firstChunk, lastChunk]);

  const current = colors.current;
  return (line) => {
    const chunk = Math.floor(line / current.size);
    return current.chunks.get(chunk)?.[line - chunk * current.size] ?? null;
  };
}
