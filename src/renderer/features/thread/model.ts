/**
 * From a thread's items to the rows the timeline draws.
 *
 * Items arrive flat and in order. The answer is text; everything about how
 * the tool got there (thinking, tool calls, plans, approvals that were given)
 * is work, and consecutive work between two pieces of answer text forms one
 * group. A sub-agent's calls hang under the call that started it.
 *
 * Rows keep their identity from one build to the next when nothing they are
 * made of changed, so only the row that is streaming re-renders.
 */
import { LANGUAGES } from '../../../shared/i18n';
import {
  type Item,
  type Notice,
  type PersonRequest,
  requestStands,
} from '../../../shared/sessions';
import { threadStrings } from './strings';

export type UserItem = Extract<Item, { kind: 'user' }>;
export type TextItem = Extract<Item, { kind: 'text' }>;
export type ReasoningItem = Extract<Item, { kind: 'reasoning' }>;
export type ToolItem = Extract<Item, { kind: 'tool' }>;
export type PlanItem = Extract<Item, { kind: 'plan' }>;
export type RequestItem = Extract<Item, { kind: 'request' }>;
export type NoticeItem = Extract<Item, { kind: 'notice' }>;
export type TurnEndItem = Extract<Item, { kind: 'turnEnd' }>;

/** One line of work. An approval that was answered is work too: it says how a step was let through. */
export type WorkItem = ReasoningItem | ToolItem | PlanItem | RequestItem;

export interface WorkNode {
  readonly item: WorkItem;
  /** Calls made by the sub-agent this call started. */
  readonly children: readonly WorkNode[];
  /** The call was cut short when the person stopped the turn: it did not fail by itself. */
  readonly stopped?: true;
}

export type TimelineRow =
  | { readonly kind: 'user'; readonly key: string; readonly item: UserItem }
  | { readonly kind: 'text'; readonly key: string; readonly item: TextItem }
  | {
      readonly kind: 'work';
      readonly key: string;
      readonly nodes: readonly WorkNode[];
      /** Its turn is still running: the group stays open. */
      readonly live: boolean;
      /** The item that carries the working indicator, when it is in this group. */
      readonly activeId: string | null;
      readonly durationMs: number;
      /** The running turn's newest row: nothing came after these steps yet. */
      readonly tail: boolean;
      /** When the running turn began, on the row that is its newest: its clock counts from here. */
      readonly since: number | null;
    }
  | { readonly kind: 'request'; readonly key: string; readonly item: RequestItem }
  | { readonly kind: 'notice'; readonly key: string; readonly item: NoticeItem }
  | { readonly kind: 'notices'; readonly key: string; readonly items: readonly NoticeItem[] }
  | {
      readonly kind: 'footer';
      readonly key: string;
      readonly item: TurnEndItem;
      /** The answer of the turn, piece by piece, for "copy answer". */
      readonly texts: readonly TextItem[];
      /** Why the turn stopped, when a notice of the turn said so. */
      readonly reason: string | null;
      /**
       * It ended by itself, but not all it tried went through: its last step was refused or
       * failed, or it left something only the person can set up. Its mark does not say "done".
       */
      readonly partly: boolean;
      /** When the turn's first item came: its time, when the tool did not say it. */
      readonly since: number | null;
    }
  | {
      /**
       * The turn runs and no row above says so: one line with the sign of work and the turn's
       * clock. Folded, a turn that writes its answer has it too, under the words that arrive: it
       * is the line its footer takes the place of.
       */
      readonly kind: 'working';
      readonly key: string;
      readonly since: number;
      /** The answer is being written right above. */
      readonly writing: boolean;
    };

export type RowKind = TimelineRow['kind'];

export interface BuildOptions {
  /** The thread has a turn in progress (running, or waiting for the person). */
  readonly running: boolean;
  /**
   * A turn's steps fold into one line: the newest group's own line says the turn works, so no
   * separate working row is added under it.
   */
  readonly foldWork?: boolean;
}

/** When a turn's first item came: the person's message, which every clock of it counts from. */
function startOfTurn(items: readonly Item[], turnId: string): number {
  for (const item of items) if (item.turnId === turnId) return item.at;
  return Date.now();
}

/** A notice the person has to act on: it never folds and it carries a state color. */
export function mustAct(notice: Notice): boolean {
  return notice.level === 'error' || notice.code === 'limitReached';
}

/** Notices that only repeat what the turn footer says. */
function wasDenied({ type, choices, answeredWith }: PersonRequest): boolean {
  return (
    type === 'approval' && choices.find((choice) => choice.id === answeredWith)?.role === 'deny'
  );
}

function isTurnEndNotice(notice: Notice): boolean {
  return notice.code === 'interrupted' || notice.code === 'failed';
}

/**
 * A stored reason that is only the footer's own status word. The engine writes
 * it in the language set when the turn ended, so every language is asked.
 */
function onlyStatus(text: string, status: 'interrupted' | 'failed'): boolean {
  const said = text.trim().replace(/\.$/, '').toLowerCase();
  return LANGUAGES.some((language) => {
    const words = threadStrings[language];
    return (status === 'failed' ? words.turnFailed : words.turnInterrupted).toLowerCase() === said;
  });
}

function startOf(item: WorkItem): number {
  return item.kind === 'tool' ? item.tool.startedAt : item.at;
}

function endOf(item: WorkItem): number {
  if (item.kind === 'tool') return item.tool.endedAt ?? item.tool.startedAt;
  if (item.kind === 'reasoning') return item.at + (item.durationMs ?? 0);
  return item.at;
}

function isActive(item: Item): boolean {
  if (item.kind === 'tool') return item.tool.status === 'running';
  if (item.kind === 'reasoning') return item.streaming;
  return false;
}

function hasText(item: TextItem): boolean {
  return item.text.trim() !== '';
}

/** A call closed this close to the end of an interrupted turn was closed by the interruption. */
const STOPPED_WITHIN_MS = 1000;

export function buildRows(items: readonly Item[], options: BuildOptions): TimelineRow[] {
  // The live turn: the last turn, as long as it has not ended.
  let liveTurn: string | null = null;
  if (options.running) {
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (item === undefined || item.turnId === null) continue;
      liveTurn = item.kind === 'turnEnd' ? null : item.turnId;
      break;
    }
  }

  // Calls made by a sub-agent hang under their parent, wherever they arrive.
  const parents = new Set<string>();
  for (const item of items) if (item.kind === 'tool') parents.add(item.id);
  const childrenOf = new Map<string, ToolItem[]>();
  for (const item of items) {
    if (item.kind !== 'tool') continue;
    const parent = item.tool.parentItemId;
    if (parent === null || parent === item.id || !parents.has(parent)) continue;
    const list = childrenOf.get(parent);
    if (list === undefined) childrenOf.set(parent, [item]);
    else list.push(item);
  }
  // When each interrupted turn ended. A call closed at that moment was stopped with it.
  const interruptedAt = new Map<string, number>();
  for (const item of items) {
    if (item.kind === 'turnEnd' && item.turnId !== null && item.summary.status === 'interrupted') {
      interruptedAt.set(item.turnId, item.at);
    }
  }
  const wasStopped = (item: WorkItem): boolean => {
    if (item.kind !== 'tool' || item.tool.status !== 'failed' || item.turnId === null) return false;
    const at = interruptedAt.get(item.turnId);
    const { endedAt } = item.tool;
    return at !== undefined && endedAt !== null && Math.abs(at - endedAt) <= STOPPED_WITHIN_MS;
  };
  const nodeOf = (item: WorkItem, depth: number): WorkNode => {
    const children = depth < 8 ? (childrenOf.get(item.id) ?? []) : [];
    const node = { item, children: children.map((child) => nodeOf(child, depth + 1)) };
    return wasStopped(item) ? { ...node, stopped: true } : node;
  };

  // The one item that carries the working indicator.
  let activeId: string | null = null;
  let tail: Item | undefined;
  if (liveTurn !== null) {
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (item === undefined || item.turnId !== liveTurn) continue;
      if (tail === undefined && !(item.kind === 'text' && !hasText(item))) tail = item;
      if (isActive(item)) {
        activeId = item.id;
        break;
      }
    }
  }
  // A turn that waits for the person works on nothing: no call counts seconds until it is
  // allowed. The call it asks about is not drawn above its card either: the card says the
  // command, the file or the question once, and the step comes back once it is answered.
  let askedId: string | null = null;
  if (tail?.kind === 'request' && tail.request.state === 'pending') {
    activeId = null;
    for (let index = items.lastIndexOf(tail) - 1; index >= 0; index--) {
      const item = items[index];
      if (item === undefined || (item.kind === 'text' && !hasText(item))) continue;
      if (item.kind === 'tool' && item.turnId === tail.turnId && item.tool.status === 'running') {
        askedId = item.id;
      }
      break;
    }
  }

  // What a turn was asking when the app closed waits as it did then: its card stands where it
  // stood, and the turn has no end of its own yet. The step it asks about never ran: it is not
  // drawn above the card, nor after it is settled ("Not answered · Run git status?" is all of it).
  const lapsed = new Set<string>();
  const heldBack = new Set<string>(askedId === null ? [] : [askedId]);
  for (const item of items) {
    if (item.kind !== 'request') continue;
    const { state, leftBy, callItemId } = item.request;
    if (state === 'lapsed' && item.turnId !== null) lapsed.add(item.turnId);
    if ((state === 'lapsed' || leftBy === 'app') && callItemId !== undefined) {
      heldBack.add(callItemId);
    }
  }

  // When each turn's first item came, for the footer of a turn the tool did not time.
  const turnStart = new Map<string, number>();
  // And whether its last step went through: one that failed on the way and was put right did.
  const undone = new Map<string, boolean>();
  for (const item of items) {
    if (item.turnId === null) continue;
    if (!turnStart.has(item.turnId)) turnStart.set(item.turnId, item.at);
    if (item.kind === 'tool' && item.tool.parentItemId === null) {
      undone.set(item.turnId, item.tool.status === 'failed' || item.tool.status === 'denied');
    } else if (
      (item.kind === 'notice' && item.notice.action != null) ||
      (item.kind === 'request' && wasDenied(item.request))
    ) {
      undone.set(item.turnId, true);
    }
  }

  const rows: TimelineRow[] = [];
  let group: WorkItem[] = [];
  let notices: NoticeItem[] = [];
  let texts: TextItem[] = [];

  const flushGroup = (): void => {
    if (group.length === 0) return;
    const first = group[0] as WorkItem;
    const nodes = group.map((item) => nodeOf(item, 0));
    let end = startOf(first);
    for (const item of group) end = Math.max(end, endOf(item));
    const within = (node: WorkNode): boolean =>
      node.item.id === activeId || node.children.some(within);
    rows.push({
      kind: 'work',
      key: `work:${first.id}`,
      nodes,
      live: liveTurn !== null && first.turnId === liveTurn,
      activeId: activeId !== null && nodes.some(within) ? activeId : null,
      durationMs: Math.max(0, end - startOf(first)),
      tail: false,
      since: null,
    });
    group = [];
  };
  const flushNotices = (): void => {
    if (notices.length === 0) return;
    let run: NoticeItem[] = [];
    const flushRun = (): void => {
      const first = run[0];
      if (first === undefined) return;
      if (run.length === 1) rows.push({ kind: 'notice', key: `notice:${first.id}`, item: first });
      else rows.push({ kind: 'notices', key: `notices:${first.id}`, items: run });
      run = [];
    };
    for (const item of notices) {
      if (mustAct(item.notice)) {
        flushRun();
        rows.push({ kind: 'notice', key: `notice:${item.id}`, item });
      } else {
        run.push(item);
      }
    }
    flushRun();
    notices = [];
  };
  const flush = (): void => {
    flushGroup();
    flushNotices();
  };

  for (const item of items) {
    switch (item.kind) {
      case 'user':
        flush();
        texts = [];
        rows.push({ kind: 'user', key: `user:${item.id}`, item });
        break;
      case 'text':
        // An answer that has not said anything yet does not break the work before it.
        if (!hasText(item)) break;
        flush();
        texts.push(item);
        rows.push({ kind: 'text', key: `text:${item.id}`, item });
        break;
      case 'reasoning':
      case 'plan':
        flushNotices();
        if (group.length > 0 && group[0]?.turnId !== item.turnId) flushGroup();
        group.push(item);
        break;
      case 'tool':
        // A call made by a sub-agent is drawn under its parent, not here.
        if (childrenOf.get(item.tool.parentItemId ?? '')?.includes(item) === true) break;
        if (heldBack.has(item.id)) break;
        flushNotices();
        if (group.length > 0 && group[0]?.turnId !== item.turnId) flushGroup();
        group.push(item);
        break;
      case 'request':
        if (item.request.type === 'approval' && !requestStands(item.request)) {
          flushNotices();
          if (group.length > 0 && group[0]?.turnId !== item.turnId) flushGroup();
          group.push(item);
        } else {
          flush();
          rows.push({ kind: 'request', key: `request:${item.id}`, item });
        }
        break;
      case 'notice':
        flushGroup();
        notices.push(item);
        break;
      case 'turnEnd': {
        flushGroup();
        // The footer says why the turn stopped; the notice that said it first folds into it.
        let reason: string | null = item.summary.error;
        if (item.summary.status !== 'completed') {
          const last = notices.at(-1);
          if (last !== undefined && last.turnId === item.turnId && isTurnEndNotice(last.notice)) {
            notices.pop();
            if (!onlyStatus(last.notice.text, item.summary.status)) {
              reason = reason ?? last.notice.text;
            }
          }
        }
        flushNotices();
        if (item.turnId !== null && lapsed.has(item.turnId)) {
          texts = [];
          break;
        }
        rows.push({
          kind: 'footer',
          key: `footer:${item.id}`,
          item,
          texts,
          reason,
          partly:
            item.summary.status === 'completed' &&
            item.turnId !== null &&
            undone.get(item.turnId) === true,
          since: item.turnId === null ? null : (turnStart.get(item.turnId) ?? null),
        });
        texts = [];
        break;
      }
    }
  }
  flush();

  // The running turn's newest row is its work: those steps are still the turn's latest.
  let tailWork = false;
  const last = rows.at(-1);
  if (liveTurn !== null && last?.kind === 'work' && last.live) {
    rows[rows.length - 1] = { ...last, tail: true, since: startOfTurn(items, liveTurn) };
    tailWork = true;
  }

  if (liveTurn !== null && activeId === null && !(tailWork && options.foldWork === true)) {
    const writing = tail?.kind === 'text' && tail.streaming;
    const waits = tail?.kind === 'request' && tail.request.state === 'pending';
    if (!waits && (!writing || options.foldWork === true)) {
      const since = startOfTurn(items, liveTurn);
      rows.push({ kind: 'working', key: `working:${liveTurn}`, since, writing });
    }
  }
  return rows;
}

function sameNodes(a: readonly WorkNode[], b: readonly WorkNode[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    const left = a[index] as WorkNode;
    const right = b[index] as WorkNode;
    if (left.item !== right.item || !sameNodes(left.children, right.children)) return false;
  }
  return true;
}

function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function sameRow(a: TimelineRow, b: TimelineRow): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'work': {
      const other = b as Extract<TimelineRow, { kind: 'work' }>;
      return (
        a.live === other.live &&
        a.tail === other.tail &&
        a.since === other.since &&
        a.activeId === other.activeId &&
        a.durationMs === other.durationMs &&
        sameNodes(a.nodes, other.nodes)
      );
    }
    case 'notices':
      return sameList(a.items, (b as Extract<TimelineRow, { kind: 'notices' }>).items);
    case 'footer': {
      const other = b as Extract<TimelineRow, { kind: 'footer' }>;
      return (
        a.item === other.item &&
        a.reason === other.reason &&
        a.partly === other.partly &&
        a.since === other.since &&
        sameList(a.texts, other.texts)
      );
    }
    case 'working': {
      const other = b as Extract<TimelineRow, { kind: 'working' }>;
      return a.since === other.since && a.writing === other.writing;
    }
    default:
      return a.item === (b as typeof a).item;
  }
}

/** Keeps the previous row object wherever the new one is made of the same things. */
export function shareRows(
  previous: readonly TimelineRow[],
  next: readonly TimelineRow[],
): TimelineRow[] {
  if (previous.length === 0) return [...next];
  const byKey = new Map<string, TimelineRow>();
  for (const row of previous) byKey.set(row.key, row);
  return next.map((row) => {
    const before = byKey.get(row.key);
    return before !== undefined && sameRow(before, row) ? before : row;
  });
}

/** How many lines of work a group stands for: its own steps, not a sub-agent's. */
export function stepCount(nodes: readonly WorkNode[]): number {
  return nodes.length;
}

/**
 * The space above a row, in pixels, by what comes before it. Values are from
 * the space scale; the stylesheet maps them (`data-gap`).
 */
export function gapBefore(previous: RowKind | null, kind: RowKind): 0 | 4 | 8 | 12 | 16 | 32 {
  if (previous === null) return 0;
  if (kind === 'user') return 32;
  if (previous === 'user') return 16;
  // The line of a running turn under its answer is the one its footer takes the place of.
  if (kind === 'footer' || (kind === 'working' && previous === 'text')) return 8;
  if (kind === 'notice' || kind === 'notices') return previous === 'notice' ? 4 : 12;
  if (previous === 'notice' || previous === 'notices') return 12;
  if (kind === 'work' && previous === 'work') return 4;
  if (kind === 'working') return previous === 'work' ? 4 : 12;
  return 12;
}
