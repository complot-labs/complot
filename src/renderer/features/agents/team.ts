/**
 * What a chief of staff adds to the section, kept current by the host's
 * events: the tasks it handed to others, what agents offer the person, the
 * briefings, the check-ins, everything that waits for the person, and the
 * rooms with what was said in them. Nothing here polls.
 */

import { useEffect, useSyncExternalStore } from 'react';
import type {
  Agent,
  AgentMessage,
  AgentStatus,
  AttentionList,
  Briefing,
  CheckIn,
  Delegation,
  Proposal,
  Room,
  RoomMessage,
} from '../../../shared/agents';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';
import { watchEntrances } from './chief/roster';
import { wireGoals } from './goals/store';
import { type AgentsState, agentsStore, chooseThread, selectAgent, selectRoom } from './store';

/** What was said in one room, as far as it was read. */
export interface RoomTalk {
  readonly phase: 'loading' | 'ready' | 'error';
  /** Oldest first. */
  readonly messages: readonly RoomMessage[];
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
}

/** A place in a conversation the person asked to land on; the row there marks itself once. */
export interface Jump {
  readonly threadId: string;
  /** The item to land on; `null` lands on the end of a turn instead. */
  readonly itemId: string | null;
  /** The turn whose last word to land on, when no item is named. */
  readonly turnId: string | null;
  /** An ask to land on, wherever it stands: its open card, or the request that still waits. */
  readonly ask?: string | null;
  readonly round: number;
}

export interface TeamState {
  readonly delegations: Readonly<Record<string, Delegation>>;
  /** Messages one agent sent another, as far as they were read: each sender's card. */
  readonly messages: Readonly<Record<string, AgentMessage>>;
  readonly proposals: Readonly<Record<string, Proposal>>;
  readonly briefings: Readonly<Record<string, Briefing>>;
  readonly checkIns: Readonly<Record<string, CheckIn>>;
  readonly attention: AttentionList;
  readonly rooms: readonly Room[];
  readonly talks: Readonly<Record<string, RoomTalk>>;
  readonly jump: Jump | null;
  /** The rooms were read at least once: a room that is not among them is gone. */
  readonly roomsRead: boolean;
}

const NOTHING_WAITS: AttentionList = {
  items: [],
  counts: {
    question: 0,
    approval: 0,
    takeOver: 0,
    proposal: 0,
    routinePaused: 0,
    signedOut: 0,
    decide: 0,
    ready: 0,
    failed: 0,
  },
};

export const teamStore = createStore<TeamState>({
  delegations: {},
  messages: {},
  proposals: {},
  briefings: {},
  checkIns: {},
  attention: NOTHING_WAITS,
  rooms: [],
  talks: {},
  jump: null,
  roomsRead: false,
});

export function useTeam(): TeamState {
  return useStore(teamStore);
}

function patch(change: Partial<TeamState>): void {
  teamStore.set((before) => ({ ...before, ...change }));
}

const byId = <T extends { readonly id: string }>(list: readonly T[]): Record<string, T> =>
  Object.fromEntries(list.map((entry) => [entry.id, entry]));

const byAge = (a: Room, b: Room): number => a.createdAt - b.createdAt;

/** How many of a room's messages are read at a time. */
const PAGE = 60;

// ------------------------------------------------------------------ loading

let wired = false;

async function load(): Promise<void> {
  // Each list stands alone: one that fails leaves the others drawn.
  const read = <T>(call: Promise<T>, put: (value: T) => void): Promise<void> =>
    call.then(put, () => undefined);
  await Promise.all([
    read(host.call('agents.delegations', { agentId: null }), (list) =>
      patch({ delegations: byId(list) }),
    ),
    read(host.call('agents.proposals', { agentId: null }), (list) =>
      patch({ proposals: byId(list) }),
    ),
    read(host.call('agents.briefings', { limit: 50 }), (list) => patch({ briefings: byId(list) })),
    read(host.call('agents.checkIns', { limit: 50 }), (list) => patch({ checkIns: byId(list) })),
    read(host.call('agents.attention'), (attention) => patch({ attention })),
    read(host.call('agents.rooms'), (rooms) =>
      patch({ rooms: [...rooms].sort(byAge), roomsRead: true }),
    ),
  ]);
}

/** Starts listening to the host and reads the team's records. Safe to call from every mount. */
export function wireTeam(): void {
  if (wired) return;
  wired = true;
  const keep =
    <K extends 'delegations' | 'messages' | 'proposals' | 'briefings' | 'checkIns'>(key: K) =>
    (entry: TeamState[K][string]): void => {
      patch({ [key]: { ...teamStore.get()[key], [entry.id]: entry } } as Partial<TeamState>);
    };
  host.on('agents.delegationChanged', keep('delegations'));
  host.on('agents.messageChanged', keep('messages'));
  host.on('agents.proposalChanged', keep('proposals'));
  host.on('agents.briefingChanged', keep('briefings'));
  host.on('agents.checkInAdded', keep('checkIns'));
  host.on('agents.attentionChanged', (attention) => patch({ attention }));
  host.on('agents.roomChanged', (room) => {
    const others = teamStore.get().rooms.filter((entry) => entry.id !== room.id);
    patch({ rooms: [...others, room].sort(byAge) });
  });
  host.on('agents.roomRemoved', ({ id }) => {
    const { [id]: _gone, ...talks } = teamStore.get().talks;
    patch({ rooms: teamStore.get().rooms.filter((entry) => entry.id !== id), talks });
    if (agentsStore.get().roomId === id) selectRoom(null);
  });
  host.on('agents.roomMessage', (message) => {
    const talk = teamStore.get().talks[message.roomId];
    // A room that was never opened reads its messages when it is.
    if (talk === undefined || talk.phase !== 'ready') return;
    if (talk.messages.some((entry) => entry.id === message.id)) return;
    const messages = [...talk.messages, message].sort((a, b) => a.seq - b.seq);
    patch({ talks: { ...teamStore.get().talks, [message.roomId]: { ...talk, messages } } });
  });
  // An agent the chief creates comes into the roster with its entrance.
  watchEntrances();
  wireGoals();
  let was = host.status;
  host.onStatus((next) => {
    if (next === 'connected' && was !== 'connected') {
      patch({ talks: {} });
      messagesRead.clear();
      void load();
    }
    was = next;
  });
  void load();
}

// ----------------------------------------------------------------- messages

/** The agents whose messages were read: each at most once, when a card first needs one. */
const messagesRead = new Set<string>();

/** Reads an agent's latest messages, once; later changes arrive as events. */
function readMessagesOf(agentId: string): void {
  if (messagesRead.has(agentId)) return;
  messagesRead.add(agentId);
  host.call('agents.messages', { agentId, limit: 200 }).then(
    (list) => patch({ messages: { ...byId(list), ...teamStore.get().messages } }),
    () => messagesRead.delete(agentId),
  );
}

/** A message by the id its event names, read with the sender's others when not yet known. */
export function useMessage(id: string, senderId: string): AgentMessage | null {
  const message = useSyncExternalStore(
    teamStore.subscribe,
    () => teamStore.get().messages[id] ?? null,
  );
  useEffect(() => {
    if (message === null && id !== '') readMessagesOf(senderId);
  }, [message, id, senderId]);
  return message;
}

// -------------------------------------------------------------------- rooms

const sorted = (list: readonly RoomMessage[]): RoomMessage[] =>
  [...list].sort((a, b) => a.seq - b.seq);

/** Reads the latest of a room, once; later messages arrive as events. */
export function openTalk(roomId: string): void {
  const known = teamStore.get().talks[roomId];
  if (known !== undefined && known.phase !== 'error') return;
  const put = (talk: RoomTalk): void => {
    patch({ talks: { ...teamStore.get().talks, [roomId]: talk } });
  };
  put({ phase: 'loading', messages: [], hasOlder: false, loadingOlder: false });
  host.call('agents.roomMessages', { roomId, limit: PAGE }).then(
    ({ messages, hasMore }) =>
      put({ phase: 'ready', messages: sorted(messages), hasOlder: hasMore, loadingOlder: false }),
    () => put({ phase: 'error', messages: [], hasOlder: false, loadingOlder: false }),
  );
}

export function loadOlderTalk(roomId: string): void {
  const talk = teamStore.get().talks[roomId];
  const first = talk?.messages[0];
  if (talk === undefined || first === undefined || !talk.hasOlder || talk.loadingOlder) return;
  const put = (next: RoomTalk): void => {
    patch({ talks: { ...teamStore.get().talks, [roomId]: next } });
  };
  put({ ...talk, loadingOlder: true });
  host.call('agents.roomMessages', { roomId, limit: PAGE, before: first.seq }).then(
    ({ messages, hasMore }) => {
      const now = teamStore.get().talks[roomId] ?? talk;
      const seen = new Set(now.messages.map((entry) => entry.id));
      put({
        ...now,
        messages: sorted([...messages.filter((entry) => !seen.has(entry.id)), ...now.messages]),
        hasOlder: hasMore,
        loadingOlder: false,
      });
    },
    () => put({ ...(teamStore.get().talks[roomId] ?? talk), loadingOlder: false }),
  );
}

/** A message of the person's joins the room as soon as the host has it. */
export function addToTalk(message: RoomMessage): void {
  const talk = teamStore.get().talks[message.roomId];
  if (talk === undefined || talk.messages.some((entry) => entry.id === message.id)) return;
  patch({
    talks: {
      ...teamStore.get().talks,
      [message.roomId]: { ...talk, messages: sorted([...talk.messages, message]) },
    },
  });
}

// ------------------------------------------------------------------ reading

/** The chief of staff, when there is one. */
export function chiefOf(state: AgentsState): Agent | null {
  return state.agents.find((agent) => agent.primary) ?? null;
}

export interface TeamCount {
  readonly working: number;
  readonly failed: number;
  readonly limited: number;
  readonly needsYou: number;
}

/**
 * The team in numbers: who is at work (the chief counts: its tile must not say all is
 * quiet while it writes), who failed, who is out of quota, and what waits for the person.
 */
export function teamCount(
  agents: readonly Agent[],
  statuses: Readonly<Record<string, AgentStatus>>,
  attention: AttentionList,
  /** Threads of Code the agents have at work. */
  threads = 0,
): TeamCount {
  let working = threads;
  let failed = 0;
  let limited = 0;
  for (const agent of agents) {
    const state = statuses[agent.id]?.state;
    if (state === 'working') working++;
    else if (state === 'failed') failed++;
    else if (state === 'limited') limited++;
  }
  return { working, failed, limited, needsYou: attention.items.length };
}

/** The room on screen, when the section shows one. */
export function shownRoom(state: AgentsState, team: TeamState): Room | null {
  if (state.roomId === null) return null;
  return team.rooms.find((room) => room.id === state.roomId) ?? null;
}

// ------------------------------------------------------------------ jumping

let rounds = 0;

/**
 * Shows an agent's conversation and, when an item (or a turn) is named, lands
 * on it: the row marks itself once it is drawn.
 */
export function openAt(
  agentId: string,
  threadId: string | null,
  itemId: string | null,
  turnId: string | null = null,
): void {
  const state = agentsStore.get();
  selectAgent(agentId);
  if (threadId !== null) {
    const main = (state.conversations[agentId] ?? []).find((entry) => entry.main);
    chooseThread(agentId, main?.thread.id === threadId ? null : threadId);
    if (itemId !== null || turnId !== null) {
      patch({ jump: { threadId, itemId, turnId, round: ++rounds } });
    }
  }
}

/** Shows the conversation where an agent's ask is answered and lands on that ask. */
export function openAsk(agentId: string, threadId: string, askId: string | null): void {
  openAt(agentId, threadId, null);
  patch({ jump: { threadId, itemId: null, turnId: null, ask: askId, round: ++rounds } });
}

export function clearJump(round: number): void {
  if (teamStore.get().jump?.round === round) patch({ jump: null });
}
