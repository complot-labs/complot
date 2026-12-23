/**
 * The page's worker. It keeps the page's own files, so that the page opens and says "Can't reach
 * the computer" when it cannot be reached, instead of the browser's own error; and it carries the
 * notifications (`connection/worker.ts`, imported for what it listens to).
 *
 * The computer comes first, always: what is kept is shown only when it does not answer, so a new
 * version of the app is on the phone at its next opening. Nothing of the person's work is ever
 * kept: only files of the page, never an answer of the computer.
 */

import './connection/worker';

interface ExtendableEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(answer: Promise<Response>): void;
}
interface WorkerScope {
  readonly location: Location;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
}
const scope = self as unknown as WorkerScope;

/** Written by the build: what the page's first picture is made of. */
declare const __POCKET_FILES__: readonly string[];
const FILES = __POCKET_FILES__;
const CACHE = 'complot-page';
const PAGE = '/';
/** The computer has this long to give the page before the one kept is shown. */
const PATIENCE_MS = 6000;

const own = (url: URL): boolean => url.origin === scope.location.origin;
/** A file whose name says its content: one that is kept is right for ever. */
const named = (url: URL): boolean => url.pathname.startsWith('/assets/');

async function keep(): Promise<void> {
  const cache = await caches.open(CACHE);
  await cache.addAll([PAGE, ...FILES]);
}

/** What an older version of the app had is of no use to this one. */
async function tidy(): Promise<void> {
  const cache = await caches.open(CACHE);
  const wanted = new Set([PAGE, ...FILES]);
  for (const request of await cache.keys()) {
    if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
  }
}

async function page(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  try {
    const answer = await fetch(request, { signal: AbortSignal.timeout(PATIENCE_MS) });
    // The network's own page for a computer that does not answer is not ours.
    if (answer.status >= 500) throw new Error('away');
    if (answer.ok) await cache.put(PAGE, answer.clone());
    return answer;
  } catch (error) {
    const kept = await cache.match(PAGE);
    if (kept === undefined) throw error;
    return kept;
  }
}

async function file(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request);
  if (kept !== undefined) return kept;
  const answer = await fetch(request);
  if (answer.ok) await cache.put(request, answer.clone());
  return answer;
}

scope.addEventListener('install', (event) => {
  event.waitUntil(keep().then(() => scope.skipWaiting()));
});
scope.addEventListener('activate', (event) => {
  event.waitUntil(tidy().then(() => scope.clients.claim()));
});
scope.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !own(url)) return;
  if (request.mode === 'navigate' && url.pathname === PAGE) event.respondWith(page(request));
  else if (named(url)) event.respondWith(file(request));
  // Everything else is the computer's to answer (`/door/`), or a file of its own.
});
