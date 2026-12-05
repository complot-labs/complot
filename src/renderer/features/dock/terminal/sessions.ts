import { useEffect } from 'react';
import type { TerminalInfo } from '../../../../shared/terminal';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';

/**
 * What this window knows about the host's terminal sessions: one listing the
 * first time anything asks, then the host's own events. It is what lets the
 * tab strip show the state of a terminal whose view is not mounted. Nothing
 * here starts, attaches to or ends a shell, and nothing polls.
 */

export type Sessions = ReadonlyMap<string, TerminalInfo>;

export type SessionEvent =
  | { readonly type: 'changed'; readonly info: TerminalInfo }
  | { readonly type: 'exited'; readonly id: string; readonly exitCode: number | null }
  | { readonly type: 'removed'; readonly id: string }
  /**
   * The answer to a listing. `touched` are the sessions an event spoke of
   * while the listing was on its way: the event is the newer word on those.
   */
  | {
      readonly type: 'listed';
      readonly infos: readonly TerminalInfo[];
      readonly touched: ReadonlySet<string>;
    };

/** The sessions after an event. Returns the same map when nothing changed. */
export function reduce(sessions: Sessions, event: SessionEvent): Sessions {
  switch (event.type) {
    case 'changed':
      return new Map(sessions).set(event.info.id, event.info);
    case 'exited': {
      const known = sessions.get(event.id);
      if (known === undefined || known.status === 'exited') return sessions;
      return new Map(sessions).set(event.id, {
        ...known,
        status: 'exited',
        exitCode: event.exitCode,
        command: null,
      });
    }
    case 'removed': {
      if (!sessions.has(event.id)) return sessions;
      const next = new Map(sessions);
      next.delete(event.id);
      return next;
    }
    case 'listed': {
      const next = new Map<string, TerminalInfo>();
      for (const info of event.infos) {
        if (!event.touched.has(info.id)) next.set(info.id, info);
      }
      for (const id of event.touched) {
        const current = sessions.get(id);
        if (current !== undefined) next.set(id, current);
      }
      return next;
    }
  }
}

/** Where the sessions come from: the host, or a stand-in in tests. */
export interface SessionSource {
  list(): Promise<readonly TerminalInfo[]>;
  /** Every change of any session, as it happens. Returns the undo. */
  subscribe(listener: (event: Exclude<SessionEvent, { type: 'listed' }>) => void): () => void;
  /** The host came back after it was gone: what it held went with it. Returns the undo. */
  onRestart(listener: () => void): () => void;
}

const viaHost: SessionSource = {
  list: () => host.call('terminal.list', {}),
  subscribe(listener) {
    const offs = [
      host.on('terminal.changed', (info) => listener({ type: 'changed', info })),
      host.on('terminal.exited', ({ id, exitCode }) => listener({ type: 'exited', id, exitCode })),
      host.on('terminal.removed', ({ id }) => listener({ type: 'removed', id })),
    ];
    return () => {
      for (const off of offs) off();
    };
  },
  onRestart(listener) {
    let connected = host.status === 'connected';
    return host.onStatus((status) => {
      const now = status === 'connected';
      if (now && !connected) listener();
      connected = now;
    });
  },
};

let source: SessionSource = viaHost;
const store = createStore<Sessions>(new Map());
/** False until the first listing answered: before that, a session not in the map may still live. */
const listed = createStore(false);
let unwire: (() => void) | null = null;
let listing: Promise<void> | null = null;
/** Sessions an event spoke of while a listing is on its way. */
let touched: Set<string> | null = null;

/** For tests: sessions from a stand-in. Forgets what is known. Returns the undo. */
export function setSessionSource(next: SessionSource): () => void {
  const before = source;
  forget();
  source = next;
  return () => {
    forget();
    source = before;
  };
}

function forget(): void {
  unwire?.();
  unwire = null;
  listing = null;
  touched = null;
  store.set(new Map());
  listed.set(false);
  ended.clear();
  dismissed.set(new Set());
}

function apply(event: SessionEvent): void {
  store.set((sessions) => reduce(sessions, event));
  if (event.type === 'removed') {
    ended.delete(event.id);
    dismissed.set((urls) => {
      const kept = [...urls].filter((key) => !key.startsWith(`${event.id} `));
      return kept.length === urls.size ? urls : new Set(kept);
    });
  }
}

/** Asks the host what it has now. One listing at a time; the events stay the newer word. */
export function refreshSessions(): Promise<void> {
  if (listing !== null) return listing;
  const during = new Set<string>();
  touched = during;
  const task: Promise<void> = source
    .list()
    .then((infos) => {
      if (listing !== task) return;
      apply({ type: 'listed', infos, touched: during });
      listed.set(true);
    })
    .catch((error: unknown) => reportError('error', error))
    .finally(() => {
      if (listing !== task) return;
      listing = null;
      touched = null;
    });
  listing = task;
  return task;
}

/** Starts following the host's sessions, once: its events from now on, and one listing. */
export function watchSessions(): void {
  if (unwire !== null) return;
  const offEvents = source.subscribe((event) => {
    touched?.add(event.type === 'changed' ? event.info.id : event.id);
    apply(event);
  });
  const offRestart = source.onRestart(() => {
    // A new host holds none of the old shells: ask again, and trust only that answer.
    listing = null;
    touched = null;
    listed.set(false);
    void refreshSessions();
  });
  unwire = () => {
    offEvents();
    offRestart();
  };
  void refreshSessions();
}

export function getSessions(): Sessions {
  return store.get();
}

export function sessionsListed(): boolean {
  return listed.get();
}

/** What a call just answered (a new session, a rename), without waiting for its event. */
export function putSession(info: TerminalInfo): void {
  touched?.add(info.id);
  apply({ type: 'changed', info });
}

/** The sessions the host has, and whether its first answer arrived. Starts following them. */
export function useSessions(): { readonly sessions: Sessions; readonly ready: boolean } {
  useEffect(watchSessions, []);
  return { sessions: useStore(store), ready: useStore(listed) };
}

// ------------------------------------------------- what the person did here

/** Shells the person ended themselves (Kill): their exit is not a failure. */
const ended = new Set<string>();

export function markEnded(sessionId: string): void {
  ended.add(sessionId);
}

export function endedByPerson(sessionId: string): boolean {
  return ended.has(sessionId);
}

/** Addresses whose "open in the browser" line the person dismissed, as `session address`. */
const dismissed = createStore<ReadonlySet<string>>(new Set());

export function dismissAddress(sessionId: string, url: string): void {
  dismissed.set((urls) => new Set(urls).add(`${sessionId} ${url}`));
}

export function useDismissedAddresses(): (sessionId: string, url: string) => boolean {
  const urls = useStore(dismissed);
  return (sessionId, url) => urls.has(`${sessionId} ${url}`);
}
