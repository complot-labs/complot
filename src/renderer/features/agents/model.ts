/**
 * What the Agents section decides without drawing anything: which state an
 * agent's character shows, how the roster is grouped, where a run of bubbles starts and
 * ends, and what an empty conversation can start from. (A thread's item changes are applied
 * where a Code thread's are: `thread/item-ops.ts`.)
 */
import type {
  Agent,
  AgentConversation,
  AgentFolder,
  AgentQuestion,
  AgentStatus,
  AttentionItem,
} from '../../../shared/agents';
import type { Attachment, Item, MessageOrigin, ProviderStatus } from '../../../shared/sessions';
import { withoutFinalPeriod } from '../../../shared/wording';
import type { FaceState } from '../motif/face/looks';
import type { TimelineRow } from '../thread';
import type { DetailsSection } from './store';

// -------------------------------------------------------------------- state

/** The character is the status light: one state of its own per state of the agent. */
export function faceStateOf(status: AgentStatus | undefined): FaceState {
  switch (status?.state) {
    case 'working':
      // What it is doing shows too: thinking, in its browser, or anything else.
      if (status.activityKind === 'thinking') return 'thinking';
      return status.activityKind === 'browser' ? 'browsing' : 'working';
    case 'waiting':
      return 'waiting';
    case 'doneUnread':
      return 'done';
    case 'failed':
      return 'failed';
    case 'paused':
      return 'asleep';
    case 'limited':
      return 'limited';
    default:
      return 'idle';
  }
}

export type Verb = 'answer' | 'review' | 'takeOver';

/** What the person is asked to do, when the agent waits for them. */
export function verbOf(status: AgentStatus | undefined): Verb | null {
  if (status === undefined || status.state !== 'waiting') return null;
  return status.waitingFor ?? 'answer';
}

// ------------------------------------------------------------------- roster

/** Both groups in the order the person gave them: nothing an agent does moves its row. */
export interface RosterGroups {
  readonly pinned: readonly Agent[];
  readonly rest: readonly Agent[];
}

/** When an agent last did or received something: its newest conversation, else its creation. */
export function lastActivity(
  agent: Agent,
  conversations: readonly AgentConversation[] | undefined,
): number {
  let at = agent.createdAt;
  for (const conversation of conversations ?? []) {
    if (conversation.thread.updatedAt > at) at = conversation.thread.updatedAt;
  }
  return at;
}

/**
 * The conversation that moved last, archived ones left out: the one whose last message the
 * roster shows when nothing else is said. A stop in a side conversation is newer than the
 * main conversation's last answer, so the row says the stop, not "Done.".
 */
export function latestConversation(
  conversations: readonly AgentConversation[] | undefined,
): AgentConversation | null {
  let latest: AgentConversation | null = null;
  for (const conversation of conversations ?? []) {
    if (conversation.thread.archivedAt !== null) continue;
    if (latest === null || conversation.thread.updatedAt > latest.thread.updatedAt) {
      latest = conversation;
    }
  }
  return latest;
}

function matches(agent: Agent, words: readonly string[]): boolean {
  const text = `${agent.name} ${agent.role}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/**
 * What each agent waits on the person for, from the list of everything that waits (oldest
 * first): its oldest thing. The row "Needs you" counts and opens that same list, so the two
 * never tell different stories.
 */
export function waitsByAgent(items: readonly AttentionItem[]): ReadonlyMap<string, AttentionItem> {
  const waits = new Map<string, AttentionItem>();
  for (const item of items) {
    // Work of Code it left to be taken home is the person's, not what the agent is at.
    if (item.kind !== 'ready' && !waits.has(item.agentId)) waits.set(item.agentId, item);
  }
  return waits;
}

const inOrder = (agents: readonly Agent[]): readonly Agent[] =>
  [...agents].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);

export function rosterGroups(agents: readonly Agent[], query: string): RosterGroups {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = inOrder(
    words.length === 0 ? agents : agents.filter((agent) => matches(agent, words)),
  );
  return {
    pinned: shown.filter((agent) => agent.pinned),
    rest: shown.filter((agent) => !agent.pinned),
  };
}

/**
 * The whole order after `id` moves before `beforeId` (`null`: to the end) in the group it lands
 * in: the pinned ones, or the rest.
 */
export function movedAgents(
  agents: readonly Agent[],
  id: string,
  beforeId: string | null,
  pinned: boolean,
): readonly string[] {
  const others = inOrder(agents).filter((agent) => agent.id !== id);
  const ids = (group: boolean): string[] =>
    others.filter((agent) => agent.pinned === group).map((agent) => agent.id);
  const lands = ids(pinned);
  const at = beforeId === null ? -1 : lands.indexOf(beforeId);
  if (at < 0) lands.push(id);
  else lands.splice(at, 0, id);
  return pinned ? [...lands, ...ids(false)] : [...ids(true), ...lands];
}

// ------------------------------------------------------------------ bubbles

/** Who a row of the conversation belongs to. */
export type Author = 'person' | 'agent' | 'peer' | 'routine' | 'none';

/**
 * What the agent did (it remembered, asked, scheduled, offered, told the person) belongs to its
 * run; a warning does not, nor do the events drawn across the conversation (a task handed over,
 * a briefing's start).
 */
function noticeAuthor(subject: string | undefined): Author {
  return subject === undefined || subject === 'delegation' || subject === 'briefing'
    ? 'none'
    : 'agent';
}

/**
 * Who a message in the conversation is from, by its origin; its text is never read for that.
 * The conversation over the agent's page reads it too: what is not the person's is not drawn as theirs.
 */
export function messageAuthor(origin: MessageOrigin | null): Author {
  switch (origin?.kind) {
    case 'routine':
    case 'watch':
      return 'routine';
    case 'agent':
      return 'peer';
    case 'room':
      return origin.agentId === null ? 'person' : 'peer';
    case 'briefing':
    case 'greeting':
    case 'presence':
    case 'goal':
    case 'code':
      return 'none';
    default:
      return 'person';
  }
}

export function authorOf(row: TimelineRow): Author {
  switch (row.kind) {
    case 'user':
      return messageAuthor(row.item.origin ?? null);
    case 'text':
    case 'work':
    case 'request':
      return 'agent';
    case 'notice':
      return noticeAuthor(row.item.notice.subject?.kind);
    case 'notices':
      // Lines that came together (a notification, then the end of a routine) are the agent's
      // when each of them is: they stay in its run, under one face.
      return row.items.every((item) => noticeAuthor(item.notice.subject?.kind) === 'agent')
        ? 'agent'
        : 'none';
    default:
      return 'none';
  }
}

/** When a row happened; `null` for rows that mark no moment. */
export function rowTime(row: TimelineRow): number | null {
  switch (row.kind) {
    case 'user':
    case 'text':
    case 'request':
    case 'notice':
    case 'footer':
      return row.item.at;
    case 'work':
      return row.nodes[0]?.item.at ?? null;
    case 'notices':
      return row.items[0]?.at ?? null;
    case 'working':
      return null;
  }
}

/** Messages of one author this close together are one run: one face, one time. */
export const RUN_GAP_MS = 5 * 60_000;
/** After this much silence the conversation says what time it is again. */
export const TIME_GAP_MS = 30 * 60_000;

/** Rows that draw nothing in a conversation: they never part two messages. */
export function isSilent(row: TimelineRow): boolean {
  if (row.kind === 'working') return true;
  return row.kind === 'footer' && row.item.summary.status === 'completed';
}

function dayOf(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export interface RowPlace {
  readonly author: Author;
  /** First of its run: the agent's face goes here. */
  readonly startsRun: boolean;
  /** Last of its run: the corner toward the author is round again. */
  readonly endsRun: boolean;
  /** A separator comes before the row: the day changed (`day`), or enough time passed (`time`). */
  readonly separator: 'day' | 'time' | null;
  readonly at: number | null;
  /** The turn the row belongs to: the face of its run follows that turn's state. */
  readonly turnId: string | null;
}

/** The turn a row belongs to. */
function rowTurn(row: TimelineRow): string | null {
  switch (row.kind) {
    case 'work':
      return row.nodes[0]?.item.turnId ?? null;
    case 'notices':
      return row.items[0]?.turnId ?? null;
    case 'working':
      return null;
    default:
      return row.item.turnId;
  }
}

export function placeRow(
  row: TimelineRow,
  previous: TimelineRow | null,
  next: TimelineRow | null,
): RowPlace {
  const author = authorOf(row);
  const at = rowTime(row);
  const before = previous === null ? null : rowTime(previous);
  const after = next === null ? null : rowTime(next);

  let separator: RowPlace['separator'] = null;
  if (at !== null && !isSilent(row)) {
    if (previous === null || (before !== null && dayOf(before) !== dayOf(at))) separator = 'day';
    else if (before !== null && at - before > TIME_GAP_MS) separator = 'time';
  }

  const joinsBefore =
    previous !== null &&
    separator === null &&
    author !== 'none' &&
    authorOf(previous) === author &&
    at !== null &&
    before !== null &&
    at - before <= RUN_GAP_MS;
  const joinsAfter =
    next !== null &&
    author !== 'none' &&
    authorOf(next) === author &&
    at !== null &&
    after !== null &&
    after - at <= RUN_GAP_MS &&
    dayOf(after) === dayOf(at);

  return {
    author,
    startsRun: !joinsBefore,
    endsRun: !joinsAfter,
    separator,
    at,
    turnId: rowTurn(row),
  };
}

// -------------------------------------------------------------------- items

/**
 * What Retry sends: the last turn, when it failed or was stopped, and the
 * message the person wrote to start it, with what it attached. A turn that a routine, another agent,
 * a room, an answer or the app started offers none: sending its text again
 * would put words in the person's mouth. `null` once another message went out.
 */
export function retryOf(items: readonly Item[]): {
  readonly turnId: string;
  readonly text: string;
  readonly attachments: readonly Attachment[];
} | null {
  let turnId: string | null = null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index] as Item;
    if (turnId === null) {
      if (item.kind === 'user') return null;
      if (item.kind !== 'turnEnd') continue;
      if (item.summary.status === 'completed' || item.turnId === null) return null;
      turnId = item.turnId;
      continue;
    }
    if (item.kind !== 'user' || item.turnId !== turnId) continue;
    if ((item.origin ?? null) !== null || item.text.trim() === '') return null;
    return { turnId, text: item.text, attachments: item.attachments };
  }
  return null;
}

/** A folder's own name. */
export function folderLeaf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

// -------------------------------------------------------------------- tools

/**
 * The tools as an agent can use them: a tool that cannot take an agent's
 * instructions or the app's tools is not offered for an agent, and its reason,
 * in the tool's terms, says why where the tool is picked. When it lacks both,
 * the tools' reason is the one said: instructions can reach a tool in more
 * than one way, and without the app's tools there is no agent here.
 */
export function forAgents(providers: readonly ProviderStatus[]): ProviderStatus[] {
  return providers.map((entry) => {
    if (entry.state !== 'ready') return entry;
    const lacking = (['tools', 'instructions'] as const).filter(
      (capability) => !entry.capabilities.includes(capability),
    );
    if (lacking.length === 0) return entry;
    const said = lacking.map((capability) => entry.missing[capability]).find(Boolean);
    return { ...entry, state: 'unsupported', reason: said ?? entry.reason };
  });
}

export type DetailsGroup = 'does' | 'uses' | 'asks' | 'about';

/**
 * An agent's details as the four questions a person has about it, in the order they come. What
 * it does by itself is one card, 'routines' (its watches are in it).
 */
const GROUPS: readonly (readonly [DetailsGroup, readonly DetailsSection[]])[] = [
  ['does', ['instructions', 'routines', 'speaks', 'memory']],
  ['uses', ['tools']],
  ['asks', ['permission', 'computer', 'team']],
  ['about', ['about', 'model', 'danger']],
];

/**
 * The groups of an agent's details with the sections it has. What it asks first is always there;
 * the rules of its sites only while it may use its browser: with the switch off none applies.
 */
export function detailGroups(
  agent: Pick<Agent, 'tools'> & Partial<Pick<Agent, 'primary'>>,
): readonly { readonly group: DetailsGroup; readonly sections: readonly DetailsSection[] }[] {
  const has = (section: DetailsSection): boolean => {
    // Speaking first and making new agents: only the agent that leads has a team.
    if (section === 'team' || section === 'speaks') return agent.primary === true;
    return section !== 'computer' || agent.tools.browser;
  };
  return GROUPS.map(([group, sections]) => ({ group, sections: sections.filter(has) }));
}

/** A folder path as Windows compares it: either slash, any case, no slash at the end. */
const samePath = (path: string): string =>
  path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * The folders an agent may use with a project's folder added, the project it
 * came from kept beside it; `null` when the agent may already use that folder.
 */
export function withProjectFolder(
  folders: readonly AgentFolder[],
  project: { readonly id: string; readonly path: string },
): readonly AgentFolder[] | null {
  const path = samePath(project.path);
  if (folders.some((folder) => samePath(folder.path) === path)) return null;
  return [...folders, { path: project.path, projectId: project.id }];
}

// ------------------------------------------------------- questions that moved

const ASKED_TOGETHER_MS = 5000;

/**
 * A question an agent asks is a request while its turn runs. When the turn ends first, the
 * engine closes that request and the question goes on as its own card, right under it. The
 * closed request would read "Cancelled" above a question that still stands (or that was
 * answered or dismissed since, which its card says): the conversation leaves it out. Matched
 * on the question the request carried and when it was asked, never on a sentence. A question
 * that went away with a stopped turn has no card: its request keeps its line.
 */
export function withoutMovedQuestions(
  items: readonly Item[],
  questions: Readonly<Record<string, AgentQuestion>>,
  threadId: string | null,
): readonly Item[] {
  if (threadId === null) return items;
  const asked = Object.values(questions).filter(
    (question) => question.threadId === threadId && question.state !== 'cancelled',
  );
  if (asked.length === 0) return items;
  const moved = (item: Item): boolean =>
    item.kind === 'request' &&
    // An agent's approval moves to a notice the same way its questions do.
    (item.request.type === 'question' || item.request.type === 'approval') &&
    item.request.state === 'cancelled' &&
    asked.some(
      (question) =>
        (question.kind === 'approval') === (item.request.type === 'approval') &&
        question.text === item.request.title &&
        Math.abs(question.askedAt - item.at) <= ASKED_TOGETHER_MS,
    );
  return items.some(moved) ? items.filter((item) => !moved(item)) : items;
}

/**
 * Why a tool cannot be used: its own sentence, which already names it, as a line of the app
 * (one sentence loses its final period); `null` when it gave none.
 */
export function reasonOf(provider: Pick<ProviderStatus, 'reason'>): string | null {
  const reason = provider.reason?.trim() ?? '';
  return reason === '' ? null : withoutFinalPeriod(reason);
}
