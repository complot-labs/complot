/**
 * The door to the highlighter. Nothing is loaded until a finished code block
 * asks; the work happens in a worker; results are kept so a row that scrolls
 * back into view is not highlighted twice; the worker is let go when idle.
 */
import type { HighlightLines } from './tokens';
import type { HighlightRequest, HighlightResponse } from './worker';

export type { HighlightLines, HighlightToken } from './tokens';

/** Code longer than this stays plain: highlighting it would cost more than it gives. */
export const HIGHLIGHT_LIMIT = 120_000;
/** Characters of code whose result is kept. */
const CACHE_BUDGET = 1_500_000;
/** The worker is released after this long without work. */
const IDLE_MS = 45_000;

const cache = new Map<string, HighlightLines | null>();
let cached = 0;

function remember(key: string, size: number, lines: HighlightLines | null): void {
  cache.set(key, lines);
  cached += size;
  for (const [oldest] of cache) {
    if (cached <= CACHE_BUDGET) break;
    cached -= oldest.length;
    cache.delete(oldest);
  }
}

let worker: Worker | null = null;
let broken = false;
let nextId = 1;
let idle: ReturnType<typeof setTimeout> | undefined;
const waiting = new Map<number, (lines: HighlightLines | null) => void>();
const inFlight = new Map<string, Promise<HighlightLines | null>>();

function release(): void {
  worker?.terminate();
  worker = null;
}

function settle(lines: null): void {
  for (const resolve of waiting.values()) resolve(lines);
  waiting.clear();
}

function start(): Worker | null {
  if (worker !== null) return worker;
  if (broken || typeof Worker === 'undefined') return null;
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  } catch {
    broken = true;
    return null;
  }
  worker.addEventListener('message', (event: MessageEvent<HighlightResponse>) => {
    const resolve = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    resolve?.(event.data.lines);
    if (waiting.size === 0) {
      clearTimeout(idle);
      idle = setTimeout(release, IDLE_MS);
    }
  });
  worker.addEventListener('error', () => {
    // Without the worker, code simply stays plain.
    broken = true;
    release();
    settle(null);
  });
  return worker;
}

/** The first word of a fence's info string, as the highlighter names languages. */
export function languageOf(info: string | undefined): string {
  return (
    (info ?? '')
      .trim()
      .split(/[\s,{]/)[0]
      ?.toLowerCase() ?? ''
  );
}

/** A result that is already known: lines, `null` for "stays plain", `undefined` for "not asked yet". */
export function highlighted(language: string, code: string): HighlightLines | null | undefined {
  if (language === '' || code.length > HIGHLIGHT_LIMIT) return null;
  return cache.get(`${language}\n${code}`);
}

/** Lines of tokens for `code`, or `null` when it stays plain. Never rejects. */
export function highlight(language: string, code: string): Promise<HighlightLines | null> {
  const known = highlighted(language, code);
  if (known !== undefined) return Promise.resolve(known);
  const key = `${language}\n${code}`;
  const running = inFlight.get(key);
  if (running !== undefined) return running;
  const target = start();
  if (target === null) return Promise.resolve(null);
  clearTimeout(idle);
  const id = nextId++;
  const promise = new Promise<HighlightLines | null>((resolve) => {
    waiting.set(id, resolve);
    const request: HighlightRequest = { id, language, code };
    target.postMessage(request);
  }).then((lines) => {
    inFlight.delete(key);
    if (!broken) remember(key, key.length, lines);
    return lines;
  });
  inFlight.set(key, promise);
  return promise;
}
