/**
 * What the Agents section knows, kept current by the host's events: the
 * agents, the state of each, their conversations, the coding tools, the open
 * questions, and what the person has selected. Nothing here polls.
 */
import type {
  Agent,
  AgentColor,
  AgentConversation,
  AgentFolder,
  AgentQuestion,
  AgentStatus,
  AgentTool,
} from '../../../shared/agents';
import type { PolicyMode } from '../../../shared/browser';
import type { ProviderStatus, Thread } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { quietly } from '../../lib/retry';
import { createStore, useStore } from '../../lib/store';
import { leaveScreen } from './place';

/** What the create dialog starts from. */
export interface CreatePreset {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly tools: Readonly<Partial<Record<AgentTool, boolean>>> | null;
  readonly folders: readonly AgentFolder[];
  readonly browserMode: PolicyMode | null;
  /** The face shown where the preset was offered; `null` draws a new one. */
  readonly face: { readonly seed: string; readonly color: AgentColor } | null;
  /** The dialog makes the chief of staff, from the app's own template. */
  readonly chief?: boolean;
}

export const BLANK_PRESET: CreatePreset = {
  name: '',
  role: '',
  instructions: '',
  tools: null,
  folders: [],
  browserMode: null,
  face: null,
};

export type PanelTab = 'browser' | 'details';
export type DetailsSection =
  | 'instructions'
  | 'speaks'
  | 'about'
  | 'model'
  | 'memory'
  | 'routines'
  | 'watches'
  | 'computer'
  | 'team'
  | 'tools'
  | 'danger'
  | 'permission';

export interface AgentsState {
  readonly phase: 'loading' | 'ready' | 'error';
  /** Why the agents could not be read, in the host's words. */
  readonly error: string | null;
  /** By the person's order. */
  readonly agents: readonly Agent[];
  readonly statuses: Readonly<Record<string, AgentStatus>>;
  /** Each agent's conversations that are not archived. */
  readonly conversations: Readonly<Record<string, readonly AgentConversation[]>>;
  /** An archived conversation the person opened (an earlier run of a routine), while it is chosen. */
  readonly archivedShown: AgentConversation | null;
  readonly providers: readonly ProviderStatus[];
  /** Questions that outlived the call that asked them, by id. */
  readonly questions: Readonly<Record<string, AgentQuestion>>;
  readonly selectedId: string | null;
  /** The room on screen in place of an agent's conversation; `null`: the selected agent's. */
  readonly roomId: string | null;
  /** The conversation shown for an agent, when it is not the main one. */
  readonly chosenThread: Readonly<Record<string, string>>;
  /** The create dialog, open with this to start from. */
  readonly creating: CreatePreset | null;
  readonly panelTab: PanelTab;
  /** A section of the details the person asked to see; the panel scrolls to it once. */
  readonly detailsFocus: {
    readonly section: DetailsSection;
    readonly subject: string | null;
  } | null;
}

const STORAGE_KEY = 'complot.agents.view';

interface Remembered {
  readonly selectedId: string | null;
  readonly roomId: string | null;
  readonly chosenThread: Readonly<Record<string, string>>;
  readonly panelTab: PanelTab;
}

function remembered(): Remembered {
  const nothing: Remembered = {
    selectedId: null,
    roomId: null,
    chosenThread: {},
    panelTab: 'browser',
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return nothing;
    const value = JSON.parse(raw) as Partial<Remembered> | null;
    if (typeof value !== 'object' || value === null) return nothing;
    const chosen: Record<string, string> = {};
    if (typeof value.chosenThread === 'object' && value.chosenThread !== null) {
      for (const [agentId, threadId] of Object.entries(value.chosenThread)) {
        if (typeof threadId === 'string') chosen[agentId] = threadId;
      }
    }
    return {
      selectedId: typeof value.selectedId === 'string' ? value.selectedId : null,
      roomId: typeof value.roomId === 'string' ? value.roomId : null,
      chosenThread: chosen,
      // A tab remembered from before ("computer") is the browser now.
      panelTab: value.panelTab === 'details' ? 'details' : 'browser',
    };
  } catch {
    return nothing;
  }
}

const start = remembered();

export const agentsStore = createStore<AgentsState>({
  phase: 'loading',
  error: null,
  agents: [],
  statuses: {},
  conversations: {},
  archivedShown: null,
  providers: [],
  questions: {},
  selectedId: start.selectedId,
  roomId: start.roomId,
  chosenThread: start.chosenThread,
  creating: null,
  panelTab: start.panelTab,
  detailsFocus: null,
});

function patch(change: Partial<AgentsState>): void {
  agentsStore.set((previous) => ({ ...previous, ...change }));
  if (
    'selectedId' in change ||
    'roomId' in change ||
    'chosenThread' in change ||
    'panelTab' in change
  ) {
    remember();
  }
}

function remember(): void {
  const { selectedId, roomId, chosenThread, panelTab } = agentsStore.get();
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ selectedId, roomId, chosenThread, panelTab } satisfies Remembered),
    );
  } catch {
    // Without storage the selection lasts as long as the window.
  }
}

export function useAgents(): AgentsState {
  return useStore(agentsStore);
}

const byOrder = (a: Agent, b: Agent): number => a.order - b.order || a.createdAt - b.createdAt;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// ------------------------------------------------------------------ loading

let wired = false;
let loading: Promise<void> | null = null;
/**
 * States the host announced while a read was out: newer than what that read
 * returns (the read waits for the first look at the tools, and the states it
 * got before that look still say the tool is missing).
 */
let announced: Map<string, AgentStatus> | null = null;

async function conversationsOf(agentId: string): Promise<readonly AgentConversation[]> {
  try {
    return await host.call('agents.conversations', { agentId, archived: false });
  } catch {
    return [];
  }
}

async function load(): Promise<void> {
  const heard = new Map<string, AgentStatus>();
  announced = heard;
  try {
    // A slow or restarting host is waited for quietly: the card with Try again is for the rest.
    const [agents, statuses, providers, questions] = await quietly(() =>
      Promise.all([
        host.call('agents.list'),
        host.call('agents.statuses'),
        host.call('sessions.providers'),
        host.call('agents.questions', { agentId: null }),
      ]),
    );
    const lists = await Promise.all(agents.map((agent) => conversationsOf(agent.id)));
    const conversations: Record<string, readonly AgentConversation[]> = {};
    agents.forEach((agent, index) => {
      conversations[agent.id] = lists[index] ?? [];
    });
    const sorted = [...agents].sort(byOrder);
    const before = agentsStore.get().selectedId;
    patch({
      phase: 'ready',
      error: null,
      agents: sorted,
      statuses: Object.fromEntries(
        [...statuses, ...heard.values()].map((status) => [status.agentId, status]),
      ),
      providers,
      questions: Object.fromEntries(questions.map((question) => [question.id, question])),
      conversations,
      selectedId: sorted.some((agent) => agent.id === before) ? before : (sorted[0]?.id ?? null),
    });
  } catch (error) {
    patch({ phase: 'error', error: messageOf(error) });
  } finally {
    if (announced === heard) announced = null;
  }
}

/** Reads everything again (after an error, or when the host came back). */
export function reloadAgents(): Promise<void> {
  loading ??= load().finally(() => {
    loading = null;
  });
  return loading;
}

function upsertAgent(agent: Agent): void {
  const state = agentsStore.get();
  const known = state.agents.some((entry) => entry.id === agent.id);
  const agents = known
    ? state.agents.map((entry) => (entry.id === agent.id ? agent : entry))
    : [...state.agents, agent];
  const before = state.agents.find((entry) => entry.id === agent.id);
  patch({
    agents: [...agents].sort(byOrder),
    ...(state.selectedId === null ? { selectedId: agent.id } : {}),
  });
  // A new main conversation (a new agent, another tool): its list has to be read again.
  if (!known || before?.mainThreadId !== agent.mainThreadId) void refreshConversations(agent.id);
}

async function refreshConversations(agentId: string): Promise<void> {
  const list = await conversationsOf(agentId);
  const state = agentsStore.get();
  if (!state.agents.some((agent) => agent.id === agentId)) return;
  patch({ conversations: { ...state.conversations, [agentId]: list } });
}

function threadChanged(thread: Thread): void {
  if (thread.scope.kind !== 'agent') return;
  const { agentId } = thread.scope;
  const state = agentsStore.get();
  if (state.archivedShown?.thread.id === thread.id) {
    patch({ archivedShown: { ...state.archivedShown, thread } });
  }
  const list = state.conversations[agentId];
  if (list === undefined) return;
  const index = list.findIndex((entry) => entry.thread.id === thread.id);
  if (thread.archivedAt !== null) {
    if (index >= 0) {
      patch({
        conversations: {
          ...state.conversations,
          [agentId]: list.filter((entry) => entry.thread.id !== thread.id),
        },
      });
    }
    return;
  }
  if (index < 0) {
    // Whether it is the main one or a routine's is the agents domain's to say.
    void refreshConversations(agentId);
    return;
  }
  const next = [...list];
  next[index] = { ...(list[index] as AgentConversation), thread };
  patch({ conversations: { ...state.conversations, [agentId]: next } });
}

function threadRemoved(id: string): void {
  const state = agentsStore.get();
  for (const [agentId, list] of Object.entries(state.conversations)) {
    if (!list.some((entry) => entry.thread.id === id)) continue;
    patch({
      conversations: {
        ...state.conversations,
        [agentId]: list.filter((entry) => entry.thread.id !== id),
      },
    });
    return;
  }
}

/** Starts listening to the host and reads the agents. Safe to call from every mount. */
export function wireAgents(): void {
  if (wired) return;
  wired = true;
  host.on('agents.changed', upsertAgent);
  host.on('agents.removed', ({ id }) => {
    const state = agentsStore.get();
    const agents = state.agents.filter((agent) => agent.id !== id);
    const { [id]: _status, ...statuses } = state.statuses;
    const { [id]: _list, ...conversations } = state.conversations;
    const { [id]: _thread, ...chosenThread } = state.chosenThread;
    patch({
      agents,
      statuses,
      conversations,
      chosenThread,
      selectedId: state.selectedId === id ? (agents[0]?.id ?? null) : state.selectedId,
    });
  });
  host.on('agents.statusChanged', (status) => {
    announced?.set(status.agentId, status);
    patch({ statuses: { ...agentsStore.get().statuses, [status.agentId]: status } });
  });
  host.on('agents.questionChanged', (question) => {
    patch({ questions: { ...agentsStore.get().questions, [question.id]: question } });
  });
  host.on('sessions.threadChanged', threadChanged);
  host.on('sessions.threadRemoved', ({ id }) => threadRemoved(id));
  host.on('sessions.providersChanged', (providers) => patch({ providers }));
  // The host restarted: what it knows may have moved on while it was away.
  let was = host.status;
  host.onStatus((next) => {
    if (next === 'connected' && was !== 'connected') void reloadAgents();
    was = next;
  });
  void reloadAgents();
}

// ---------------------------------------------------------------- selection

export function selectAgent(id: string): void {
  leaveScreen();
  const { selectedId, roomId } = agentsStore.get();
  if (selectedId !== id || roomId !== null) patch({ selectedId: id, roomId: null });
}

/** Shows a room in place of an agent's conversation; `null` goes back to the selected agent. */
export function selectRoom(id: string | null): void {
  if (id !== null) leaveScreen();
  if (agentsStore.get().roomId !== id) patch({ roomId: id });
}

/** Shows a conversation of an agent; `null` goes back to its main one. */
export function chooseThread(agentId: string, threadId: string | null): void {
  leaveScreen();
  const { [agentId]: _before, ...rest } = agentsStore.get().chosenThread;
  patch({ chosenThread: threadId === null ? rest : { ...rest, [agentId]: threadId } });
  if (threadId === null) return;
  const listed = agentsStore.get().conversations[agentId] ?? [];
  if (!listed.some((entry) => entry.thread.id === threadId)) void readArchived(agentId, threadId);
}

/** A conversation out of the list (an earlier run of a routine) is read when it is opened. */
async function readArchived(agentId: string, threadId: string): Promise<void> {
  const list = await host
    .call('agents.conversations', { agentId, archived: true })
    .catch((): AgentConversation[] => []);
  const found = list.find((entry) => entry.thread.id === threadId);
  if (found !== undefined && agentsStore.get().chosenThread[agentId] === threadId) {
    patch({ archivedShown: found });
  }
}

export function openCreate(preset: CreatePreset = BLANK_PRESET): void {
  // A fresh object each time: the dialog starts a new form when it differs from the last one.
  patch({ creating: { ...preset } });
}

export function closeCreate(): void {
  patch({ creating: null });
}

export function showPanelTab(tab: PanelTab): void {
  patch({ panelTab: tab });
}

/** Opens the details on one section (a routine named by a notice, the memory…). */
export function focusDetails(section: DetailsSection, subject: string | null = null): void {
  patch({ panelTab: 'details', detailsFocus: { section, subject } });
}

export function clearDetailsFocus(): void {
  if (agentsStore.get().detailsFocus !== null) patch({ detailsFocus: null });
}

// ------------------------------------------------------------------ reading

export function agentOf(state: AgentsState, id: string | null): Agent | null {
  if (id === null) return null;
  return state.agents.find((agent) => agent.id === id) ?? null;
}

/** The conversation shown for an agent: the one the person chose, else its main one. */
export function shownConversation(state: AgentsState, agent: Agent): AgentConversation | null {
  const list = state.conversations[agent.id] ?? [];
  const chosen = state.chosenThread[agent.id];
  if (chosen !== undefined) {
    const found = list.find((entry) => entry.thread.id === chosen);
    if (found !== undefined) return found;
    if (state.archivedShown?.thread.id === chosen) return state.archivedShown;
  }
  return list.find((entry) => entry.main) ?? null;
}

export function mainConversation(state: AgentsState, agentId: string): AgentConversation | null {
  return (state.conversations[agentId] ?? []).find((entry) => entry.main) ?? null;
}

/** How many agents wait for the person: the number a badge on the taskbar shows. */
export function needsYouCount(state: AgentsState): number {
  let count = 0;
  for (const agent of state.agents) {
    if (state.statuses[agent.id]?.state === 'waiting') count++;
  }
  return count;
}
