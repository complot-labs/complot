/**
 * What the chief said first, kept current by the host's events: its
 * greetings, the replies prepared for mails, the small cards under greetings.
 * In the Code section a new greeting is one quiet line in the title bar's
 * toast place; a click opens the chief's conversation at it. Nothing polls.
 */
import { useSyncExternalStore } from 'react';
import { plainLine } from '../../../../shared/plain';
import type { Greeting, Nudge, ReplyDraft } from '../../../../shared/presence';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { getSetting } from '../../../lib/settings';
import { createStore } from '../../../lib/store';
import { toast } from '../../../ui/Toast';
import { openThing } from '../../notify';
import { agentsStore } from '../store';
import { openAt } from '../team';
import { presenceStrings } from './strings';

export interface PresenceState {
  readonly greetings: Readonly<Record<string, Greeting>>;
  readonly drafts: Readonly<Record<string, ReplyDraft>>;
  readonly nudges: Readonly<Record<string, Nudge>>;
}

export const presenceStore = createStore<PresenceState>({ greetings: {}, drafts: {}, nudges: {} });

const byId = <T extends { readonly id: string }>(list: readonly T[]): Record<string, T> =>
  Object.fromEntries(list.map((entry) => [entry.id, entry]));

function keep<K extends keyof PresenceState>(key: K, entry: PresenceState[K][string]): void {
  presenceStore.set((before) => ({ ...before, [key]: { ...before[key], [entry.id]: entry } }));
}

const byTurn = new WeakMap<object, Map<string, Greeting>>();

/** The greeting a turn wrote, when it wrote one. */
export function greetingOfTurn(turnId: string | null): Greeting | null {
  if (turnId === null) return null;
  const all = presenceStore.get().greetings;
  let known = byTurn.get(all);
  if (known === undefined) {
    known = new Map();
    for (const greeting of Object.values(all)) {
      if (greeting.turnId !== null) known.set(greeting.turnId, greeting);
    }
    byTurn.set(all, known);
  }
  return known.get(turnId) ?? null;
}

export function useGreetingOfTurn(turnId: string | null): Greeting | null {
  return useSyncExternalStore(presenceStore.subscribe, () => greetingOfTurn(turnId));
}

export function useDraft(id: string): ReplyDraft | null {
  return useSyncExternalStore(
    presenceStore.subscribe,
    () => presenceStore.get().drafts[id] ?? null,
  );
}

export function useNudge(id: string): Nudge | null {
  return useSyncExternalStore(
    presenceStore.subscribe,
    () => presenceStore.get().nudges[id] ?? null,
  );
}

/** The host answered with the reply or the card as it is now. */
export function keepDraft(draft: ReplyDraft): void {
  keep('drafts', draft);
}

export function keepNudge(nudge: Nudge): void {
  keep('nudges', nudge);
}

/** Opens the chief's conversation where a greeting stands. */
export function openGreeting(greeting: Greeting): void {
  if (greeting.threadId === null) return;
  openThing({ kind: 'agent', agentId: greeting.agentId, threadId: greeting.threadId });
  openAt(greeting.agentId, greeting.threadId, null, greeting.turnId);
}

/** In the Code section, a greeting the chief just wrote is one quiet line, once. */
function toastInCode(greeting: Greeting): void {
  if (greeting.state !== 'done' || greeting.said === null) return;
  if (getSetting('workspace.section') !== 'code') return;
  const chief = agentsStore.get().agents.find((agent) => agent.id === greeting.agentId);
  const s = currentStrings(presenceStrings);
  toast({
    id: 'presence:greeting',
    text: plainLine(greeting.said),
    ...(chief === undefined ? {} : { about: chief.name }),
    action: { label: s.open, run: () => openGreeting(greeting) },
  });
}

/** Scripted runs drive time and a prepared reply from here (the host refuses it otherwise). */
interface PresenceProbe {
  jump(shiftMs: number): Promise<{ decision: string; gatherMs: number }>;
  prepare(reply: {
    app: string;
    to: string;
    subject: string;
    body: string;
    about: string | null;
    source?: string | null;
  }): Promise<{ decision: string; gatherMs: number }>;
}

let wired = false;

/** Starts listening to the host and reads what is kept. Safe to call from every mount. */
export function wirePresence(): void {
  if (wired) return;
  wired = true;
  if (import.meta.env.COMPLOT_DEV_PAGES) {
    const probe: PresenceProbe = {
      jump: (shiftMs) => host.call('agents.presenceTest', { shiftMs }),
      prepare: (reply) => host.call('agents.presenceTest', { shiftMs: 0, prepare: reply }),
    };
    (window as unknown as { __complotPresence?: PresenceProbe }).__complotPresence = probe;
  }
  host.on('agents.greetingChanged', (greeting) => {
    const before = presenceStore.get().greetings[greeting.id];
    keep('greetings', greeting);
    if (before?.state !== 'done') toastInCode(greeting);
  });
  host.on('agents.draftChanged', (draft) => keep('drafts', draft));
  host.on('agents.nudgeChanged', (nudge) => keep('nudges', nudge));
  const read = <T>(call: Promise<T>, put: (value: T) => void): Promise<void> =>
    call.then(put, () => undefined);
  void Promise.all([
    read(host.call('agents.greetings', { limit: 50 }), (list) =>
      presenceStore.set((before) => ({
        ...before,
        greetings: { ...byId(list), ...before.greetings },
      })),
    ),
    read(host.call('agents.drafts', { limit: 50 }), (list) =>
      presenceStore.set((before) => ({ ...before, drafts: { ...byId(list), ...before.drafts } })),
    ),
    read(host.call('agents.nudges', { limit: 50 }), (list) =>
      presenceStore.set((before) => ({ ...before, nudges: { ...byId(list), ...before.nudges } })),
    ),
  ]);
}
