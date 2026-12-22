/**
 * How an agent's work reads, decided without drawing anything.
 *
 * A conversation an agent keeps on a schedule is mostly the machinery of its
 * runs: the routine's whole instruction again and again, a quiet answer every
 * few minutes, rows of empty thoughts, the same ask cancelled five times. What
 * the person reads is what the agent said and did:
 *
 * - a notification it sent is a line of its own, where its work ends;
 * - a routine or a watch that ended says so right above the agent's last words;
 * - runs of the same routine or watch that ended with nothing to tell fold
 *   into one block that shows the latest answer, the earlier ones behind it;
 * - a turn's steps fold: no empty thoughts, the same act in a row is one row
 *   with a count, a try that failed before it worked is behind the one that
 *   worked, an ask and its answer are one row however many times it was put;
 * - closed, the steps are one line of what was done, from the steps' own words;
 * - short words the agent says between its steps ("Done.") are part of its work, not an
 *   answer: only what it says last in a turn stands as its answer; the same few steps
 *   repeated in turn (scroll, wait, scroll, wait) read once, each with its count;
 * - a password it was stopped from typing is a line of its own, never hidden in the steps;
 * - the page an allowed ask let it open, opened right under the ask, is that ask's act: the
 *   settled ask says it once.
 *
 * Everything here is matched on what the items carry (an origin, a tool the app
 * owns, a status), never on a sentence a model wrote.
 */

import type { AgentQuestion } from '../../../../shared/agents';
import { approvalAnswered } from '../../../../shared/asks';
import { addsTo, HANDING_OVER, OFFERING } from '../../../../shared/said';
import type { Item, PersonRequest, ToolCall } from '../../../../shared/sessions';
import { CONNECTED_APP_PREFIX } from '../../../../shared/tools';
import type { WorkNode } from '../../thread';
import { ownCall, refusedCredential, siteOf } from '../tool-words';

type ToolItem = Extract<Item, { kind: 'tool' }>;
type NoticeItem = Extract<Item, { kind: 'notice' }>;
type UserItem = Extract<Item, { kind: 'user' }>;

// ------------------------------------------------------------ notifications

/** The subject of the line a notification leaves (`notice.subject.kind`). */
export const NOTIFIED = 'notified';

/** The subject of the line a password the agent was stopped from typing leaves. */
export const REFUSED = 'refusedCredential';

/** Whether the person saw it: the toolset's own answer says when it was not shown. */
export type Shown = 'shown' | 'off' | 'none';

const textOf = (json: string | undefined): string | null => {
  if (json === undefined || json.trim() === '') return null;
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null) return null;
    const text = (value as { text?: unknown }).text;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : null;
  } catch {
    return null;
  }
};

/** A call to the person toolset's `notify` that ended, with the words it carried. */
export function notifyOf(tool: ToolCall): { readonly text: string; readonly shown: Shown } | null {
  const own = ownCall(tool.name);
  if (own === null || own.toolset !== 'person' || own.tool !== 'notify') return null;
  if (tool.status !== 'done' || tool.detail?.type !== 'generic') return null;
  const text = textOf(tool.detail.input);
  if (text === null) return null;
  // The toolset's own answers (src/host/agents/toolsets.ts), never a model's words.
  const output = tool.detail.output ?? '';
  const shown: Shown = output.includes('notifications off')
    ? 'off'
    : output.includes('not available')
      ? 'none'
      : 'shown';
  return { text, shown };
}

/** The line a refused password leaves: a notice the conversation draws as a lock and its words. */
function refusedLine(item: ToolItem): NoticeItem {
  return {
    id: item.id,
    seq: item.seq,
    turnId: item.turnId,
    at: item.tool.endedAt ?? item.at,
    kind: 'notice',
    notice: {
      level: 'info',
      code: 'refused',
      text: '',
      resetsAt: null,
      subject: { kind: REFUSED, id: item.id },
    },
  };
}

/** A call that ended a routine or a watch and went through, in a turn whose ended line says so. */
function endedHere(item: ToolItem, ends: ReadonlyMap<string, readonly string[]>): boolean {
  if (item.turnId === null || !ends.has(item.turnId) || item.tool.status !== 'done') return false;
  const own = ownCall(item.tool.name);
  return (
    (own?.toolset === 'routines' && own.tool === 'end_routine') ||
    (own?.toolset === 'watches' && own.tool === 'end_watch')
  );
}

/** The line a notification leaves: a notice the conversation draws as a bell and the words. */
function notifiedLine(item: ToolItem, text: string, shown: Shown): NoticeItem {
  return {
    id: item.id,
    seq: item.seq,
    turnId: item.turnId,
    at: item.tool.endedAt ?? item.at,
    kind: 'notice',
    notice: {
      level: 'info',
      code: shown,
      text,
      resetsAt: null,
      subject: { kind: NOTIFIED, id: item.id },
    },
  };
}

const hasWords = (item: Item): boolean => item.kind === 'text' && item.text.trim() !== '';

/** Words as said, for telling whether two say the same: case, spacing and the closing stop aside. */
const plain = (text: string): string =>
  text
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.!…"'”’]+$/u, '')
    .trim();

/**
 * Words that only say again what the turn already said to the person (its notification, the
 * reminder that started it, the end of its routine or watch): that line is the news and says
 * it once. Words stand when they add to it (`addsTo`). While they are still being written, a
 * beginning that adds nothing yet is the same.
 */
function repeatsTold(
  item: Item,
  told: ReadonlyMap<string, readonly string[]>,
  ends: ReadonlyMap<string, readonly string[]>,
): boolean {
  if (item.kind !== 'text' || item.turnId === null || !hasWords(item)) return false;
  const said = told.get(item.turnId);
  return said !== undefined && !addsTo(item.text, said, ends.has(item.turnId));
}

/**
 * What each turn said to the person before its words, by turn: the reminder that started it
 * (its name and what it asked), what a watch's mark says (the app, how many are new), and the
 * end of a routine or a watch in it (its name and reason). A routine's own instruction is not
 * among them: the answer to a routine is about what it asked. Where the routine ended, though,
 * the last words are measured against the end and what the routine was asked to watch (the
 * person wrote it): "the rug arrived, so all four orders are in" after "every order has
 * arrived" names one of the orders it watched, nothing new.
 */
function toldBefore(
  items: readonly Item[],
  isReminder: (routineId: string) => boolean,
): { readonly told: Map<string, string[]>; readonly ends: Map<string, string[]> } {
  const told = new Map<string, string[]>();
  const ends = new Map<string, string[]>();
  const add = (into: Map<string, string[]>, turnId: string, text: string): void => {
    into.set(turnId, [...(into.get(turnId) ?? []), text]);
  };
  const asked = new Map<string, string>();
  for (const item of items) {
    if (item.turnId === null) continue;
    if (item.kind === 'user') {
      const origin = item.origin ?? null;
      // What the person reads of it: a routine's instruction without the model's note.
      const said = origin?.kind === 'routine' ? (origin.said ?? item.text) : item.text;
      if (origin?.kind === 'routine' || origin?.kind === 'watch') asked.set(item.turnId, said);
      if (origin?.kind === 'routine' && isReminder(origin.routineId)) {
        add(told, item.turnId, `${origin.name}. ${said}`);
      }
      if (origin?.kind === 'watch') {
        add(told, item.turnId, `${origin.app ?? ''} ${origin.count ?? ''}`);
      }
    }
    // A task handed out is said by its card: the agent, the task and handing it over.
    // An offer is said by its card as well.
    const handed = item.kind === 'tool' ? (handedOver(item.tool) ?? offeredBy(item.tool)) : null;
    if (handed !== null) add(told, item.turnId, handed);
    // A card that asks whether a routine is still wanted asks; the words above it explain.
    if (item.kind === 'notice' && item.notice.life != null && item.notice.code === 'ended') {
      const { life } = item.notice;
      const said = `${life.name}. ${life.reason}`;
      add(told, item.turnId, said);
      add(ends, item.turnId, said);
      const instruction = asked.get(item.turnId);
      if (instruction !== undefined) add(told, item.turnId, instruction);
    }
  }
  return { told, ends };
}

const OFFERS: ReadonlySet<string> = new Set(['propose_agent', 'propose_team', 'suggest_routine']);

/** What an offer's card says when a call left one: every word it was given, and the act. */
function offeredBy(tool: ToolCall): string | null {
  const own = ownCall(tool.name);
  if (own === null || !OFFERS.has(own.tool) || tool.status !== 'done') return null;
  if (tool.detail?.type !== 'generic') return null;
  return `${tool.detail.input.replace(/[{}[\]"\\]/g, ' ')}. ${OFFERING.join(' ')}`;
}

/** What a task's card says when a call handed a task to an agent: its name, the task, the act. */
function handedOver(tool: ToolCall): string | null {
  const own = ownCall(tool.name);
  if (own?.toolset !== 'agents' || own.tool !== 'assign' || tool.status !== 'done') return null;
  let input: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(tool.detail?.type === 'generic' ? tool.detail.input : '');
    if (typeof parsed === 'object' && parsed !== null) input = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const words = (value: unknown): string => (typeof value === 'string' ? value : '');
  return `${words(input.agent)}. ${words(input.task)}. ${HANDING_OVER.join(' ')}`;
}

/**
 * Last words that said the notification again, folded into the work of their turn: that turn's
 * answer was its notification, so no earlier words of it stand as its answer either.
 */
const toldAgain = new WeakSet<object>();

function toldAsideOf(item: Extract<Item, { kind: 'text' }>): Item {
  const aside = asideOf(item);
  toldAgain.add(aside);
  return aside;
}

/** When the turn of an ended routine or watch started, by its notice (set by `withOwnLines`). */
const turnStarts = new WeakMap<object, number>();

/**
 * When the turn a routine or a watch ended in started: its line says no time of its own when
 * the mark that started the turn says the same minute.
 */
export function turnStartOf(item: Item): number | null {
  return turnStarts.get(item) ?? null;
}

/** A notice about a routine's or a watch's end (`Notice.life`). */
export function isEnded(item: Item): item is NoticeItem {
  return item.kind === 'notice' && item.notice.code === 'ended' && item.notice.life != null;
}

/**
 * The lines that belong to the agent's own voice, put where they read:
 * - a notification it sent is a line of its own, at the end of the work it was part of
 *   (before its next words, a request, the turn's end or the next message);
 * - a routine or a watch that ended in a turn where the agent also spoke sits right above
 *   its last words, so the end and the final word read as one thing;
 * - a thought with nothing in it is not drawn at all (a thought being had still is).
 * Returns the same list when nothing moved.
 */
export function withOwnLines(
  items: readonly Item[],
  options: { readonly isReminder?: (routineId: string) => boolean } = {},
): readonly Item[] {
  let changed = false;
  const out: Item[] = [];
  let waiting: NoticeItem[] = [];
  const { told, ends } = toldBefore(items, options.isReminder ?? (() => false));
  const started = new Map<string, number>();
  // Turns where a watch's end has its own line: the step that ended it is not drawn above it.
  const watchEnds = new Set<string>();
  for (const item of items) {
    if (item.kind === 'user' && item.turnId !== null) started.set(item.turnId, item.at);
    if (isEnded(item) && item.turnId !== null) {
      const at = started.get(item.turnId);
      if (at !== undefined) turnStarts.set(item, at);
      if (item.notice.life?.kind === 'watch') watchEnds.add(item.turnId);
    }
  }
  const place = (): void => {
    if (waiting.length === 0) return;
    out.push(...waiting);
    waiting = [];
  };
  for (const item of items) {
    if (item.kind === 'reasoning' && !item.streaming && item.text.trim() === '') {
      changed = true;
      continue;
    }
    if (item.kind === 'tool' && item.turnId !== null && watchEnds.has(item.turnId)) {
      const own = ownCall(item.tool.name);
      if (own?.toolset === 'watches' && own.tool === 'stop_watch' && item.tool.status === 'done') {
        changed = true;
        continue;
      }
    }
    if (item.kind === 'tool' && refusedCredential(item.tool)) {
      // Said where the person sees it at once, never folded among the steps.
      changed = true;
      if (waiting[0] !== undefined && waiting[0].turnId !== item.turnId) place();
      waiting.push(refusedLine(item));
      continue;
    }
    if (item.kind === 'tool' && endedHere(item, ends)) {
      // The ended line right after says it: "Bet check ended · …", never also "Ended a routine".
      changed = true;
      continue;
    }
    if (item.kind === 'tool') {
      const said = notifyOf(item.tool);
      if (said !== null) {
        changed = true;
        // A routine or watch that ended in the same turn says the news: its line wins, and a
        // notification that adds nothing to its reason is not drawn a second time.
        const end = item.turnId === null ? undefined : ends.get(item.turnId);
        if (end === undefined || addsTo(said.text, end, true)) {
          if (waiting[0] !== undefined && waiting[0].turnId !== item.turnId) place();
          waiting.push(notifiedLine(item, said.text, said.shown));
        }
        if (item.turnId !== null) {
          told.set(item.turnId, [...(told.get(item.turnId) ?? []), said.text]);
        }
        continue;
      }
    }
    if (item.kind === 'text' && told.size > 0 && repeatsTold(item, told, ends)) {
      // Part of the work the bell line closes: it goes in before the line, not after it.
      changed = true;
      out.push(toldAsideOf(item));
      continue;
    }
    if (
      waiting.length > 0 &&
      (item.turnId !== waiting[0]?.turnId ||
        hasWords(item) ||
        item.kind === 'user' ||
        item.kind === 'turnEnd' ||
        item.kind === 'notice' ||
        (item.kind === 'request' && item.request.state === 'pending'))
    ) {
      place();
    }
    out.push(item);
  }
  place();

  // Words folded into the work of a turn that did no work have nothing to fold behind: the
  // line that said the news is all of it.
  const worked = new Set<string>();
  for (const item of out) {
    if (item.turnId === null || toldAgain.has(item)) continue;
    if (item.kind === 'tool' || item.kind === 'request') worked.add(item.turnId);
    if (item.kind === 'reasoning' && item.text.trim() !== '') worked.add(item.turnId);
  }
  if (out.some((item) => toldAgain.has(item) && !worked.has(item.turnId ?? ''))) {
    const kept = out.filter((item) => !toldAgain.has(item) || worked.has(item.turnId ?? ''));
    out.length = 0;
    out.push(...kept);
  }

  // Last words that only said the end again are part of the work the end closes: the end
  // goes after them, so they fold behind the turn's one line with its other steps.
  const lastTold = new Map<string, Item>();
  for (const item of out)
    if (item.turnId !== null && toldAgain.has(item)) lastTold.set(item.turnId, item);
  if (lastTold.size > 0) {
    const ending = out.filter(
      (item, at) =>
        isEnded(item) &&
        item.turnId !== null &&
        lastTold.has(item.turnId) &&
        out.indexOf(lastTold.get(item.turnId) as Item) > at,
    );
    if (ending.length > 0) {
      const moved = new Set<Item>(ending);
      const kept: Item[] = [];
      for (const item of out) {
        if (moved.has(item)) continue;
        kept.push(item);
        if (item.turnId !== null && lastTold.get(item.turnId) === item) {
          for (const end of ending) if (end.turnId === item.turnId) kept.push(end);
        }
      }
      out.length = 0;
      out.push(...kept);
      changed = true;
    }
  }

  // An end said right above the last words of its turn.
  const lastWords = new Map<string, number>();
  out.forEach((item, at) => {
    if (item.turnId !== null && hasWords(item)) lastWords.set(item.turnId, at);
  });
  const moving = out.filter(
    (item, at) =>
      isEnded(item) &&
      item.turnId !== null &&
      lastWords.has(item.turnId) &&
      lastWords.get(item.turnId) !== at + 1,
  );
  if (moving.length === 0) return changed ? out : items;
  const moved = new Set(moving);
  const placed: Item[] = [];
  out.forEach((item, at) => {
    if (moved.has(item)) return;
    if (item.turnId !== null && hasWords(item) && lastWords.get(item.turnId) === at) {
      for (const end of moving) if (end.turnId === item.turnId) placed.push(end);
    }
    placed.push(item);
  });
  return placed;
}

// ------------------------------------------------------- words that grow

/**
 * What the turn of the item at `at` told the person, as `withOwnLines` measures that item's
 * words against it; `null` when it told nothing. Every routine counts as a reminder here: a
 * list that is made again too often, never one left stale.
 */
function toldOfTurn(
  items: readonly Item[],
  at: number,
): { readonly said: readonly string[]; readonly ending: boolean } | null {
  const turnId = items[at]?.turnId ?? null;
  if (turnId === null) return null;
  let from = at;
  while (from > 0 && items[from - 1]?.turnId === turnId) from--;
  let to = at;
  while (to < items.length - 1 && items[to + 1]?.turnId === turnId) to++;
  const { told, ends } = toldBefore(items.slice(from, to + 1), () => true);
  const said = [...(told.get(turnId) ?? [])];
  // A notification is told from where it was sent on.
  for (let index = from; index < at; index++) {
    const entry = items[index];
    const notified = entry?.kind === 'tool' ? notifyOf(entry.tool) : null;
    if (notified !== null) said.push(notified.text);
  }
  return said.length === 0 ? null : { said, ending: ends.has(turnId) };
}

/** Words the room reads as saying nothing a step does not (see `isTrivialAside`). */
const fewWords = (text: string): boolean => plain(text).split(' ').length <= 3;

/**
 * Whether the agent's words, grown from what the list holds to `grown`, still read as the same
 * row: then they grow beside the list and only their row draws (`thread/item-ops.ts`). The room
 * reads words by their length and whether they ask (said between steps or standing as a
 * message, `speaksAside`), by how few they are (`isTrivialAside`), and against what their turn
 * already told the person (`withOwnLines`). Words that cross one of those lines change the
 * list, once, where they cross it.
 */
export function keepsReading(
  item: Item,
  grown: string,
  items: readonly Item[],
  at: number,
): boolean {
  if (item.kind !== 'text') return true;
  const before = item.text;
  if (speaksAside(before) !== speaksAside(grown) || fewWords(before) !== fewWords(grown)) {
    return false;
  }
  const told = toldOfTurn(items, at);
  if (told === null) return true;
  return addsTo(before, told.said, told.ending) === addsTo(grown, told.said, told.ending);
}

// --------------------------------------------------------------- quiet runs

/** What started a run: a routine (a reminder is one that runs once) or a watch. */
export type RunKind = 'routine' | 'watch';

/** One earlier run of a block, behind it: when it ran and what the agent said. */
export interface FoldedRun {
  readonly id: string;
  readonly at: number;
  readonly answer: string | null;
}

export interface QuietFold {
  readonly kind: RunKind;
  /** The runs before the one shown, oldest first. */
  readonly earlier: readonly FoldedRun[];
  /** When the first run of the block ran. */
  readonly since: number;
  /** Every run of the block, the one shown with them. */
  readonly count: number;
}

export interface Folded {
  readonly items: readonly Item[];
  /** By the id of the message that starts the run shown: the runs folded behind it. */
  readonly folds: ReadonlyMap<string, QuietFold>;
}

const NO_FOLDS: ReadonlyMap<string, QuietFold> = new Map();

/**
 * The message that starts the run a block shows is handed on as a copy of itself, made once
 * per size of the block: a row keeps its identity while nothing changes, and is drawn again
 * the moment one more quiet run joins (its fold is read from the copy).
 */
const heads = new WeakMap<Item, { readonly count: number; readonly copy: UserItem }>();
const foldsOf = new WeakMap<Item, QuietFold>();

/** The quiet runs folded behind the message that starts a run, when it heads a block. */
export function foldOf(item: Item): QuietFold | null {
  return foldsOf.get(item) ?? null;
}

function headOf(user: UserItem, fold: QuietFold): UserItem {
  const known = heads.get(user);
  if (known !== undefined && known.count === fold.count) {
    foldsOf.set(known.copy, fold);
    return known.copy;
  }
  const copy: UserItem = { ...user };
  heads.set(user, { count: fold.count, copy });
  foldsOf.set(copy, fold);
  return copy;
}

/** The routine or watch a message came from, as a key; `null` for anything else. */
export function runKeyOf(item: UserItem): { readonly kind: RunKind; readonly key: string } | null {
  const origin = item.origin ?? null;
  if (origin?.kind === 'routine') return { kind: 'routine', key: `routine:${origin.routineId}` };
  if (origin?.kind === 'watch') return { kind: 'watch', key: `watch:${origin.watchId}` };
  return null;
}

/**
 * A run with nothing to tell: its turn ended completed, and nothing in it reached for the
 * person or left a trace for them (no notification, no question or approval, no request at
 * all, no notice of its own, no file made or changed). A step that failed and was tried
 * again is no news; a turn that failed is.
 */
export function isQuiet(run: readonly Item[]): boolean {
  let ended = false;
  for (const item of run) {
    switch (item.kind) {
      case 'turnEnd': {
        const { summary } = item;
        if (summary.status !== 'completed') return false;
        if (summary.filesChanged > 0 || (summary.media?.length ?? 0) > 0) return false;
        ended = true;
        break;
      }
      case 'request':
        return false;
      case 'notice':
        // A mark that says nothing to the person (the conversation was compacted) is not news.
        if (item.notice.level !== 'info' || (item.notice.subject ?? null) !== null) return false;
        break;
      case 'tool': {
        if (item.tool.status === 'running') return false;
        if (notifyOf(item.tool) !== null) return false;
        const own = ownCall(item.tool.name);
        if (own?.toolset === 'person') return false;
        break;
      }
      default:
        break;
    }
  }
  return ended;
}

interface Run {
  readonly user: UserItem;
  readonly kind: RunKind;
  readonly key: string;
  /** Where its items are in the list: from its message to the item before the next message. */
  readonly from: number;
  readonly to: number;
  readonly quiet: boolean;
}

function answerOf(items: readonly Item[], from: number, to: number): string | null {
  for (let at = to; at >= from; at--) {
    const item = items[at];
    if (item?.kind === 'text' && item.text.trim() !== '') return item.text.trim();
  }
  return null;
}

/**
 * Runs of the same routine or watch that follow one another with nothing to tell are one
 * block: the latest run stays as it is, and the ones before it leave the list (their answers
 * are kept for the block to show when it is opened). A run with news, a message of the
 * person, anything between two runs ends the block. Linear in the items; returns the same
 * list when nothing folded.
 */
export function foldQuietRuns(items: readonly Item[]): Folded {
  const runs: (Run | null)[] = [];
  let open: { user: UserItem; kind: RunKind; key: string; from: number } | null = null;
  let other = false;
  const close = (to: number): void => {
    if (open !== null) {
      const slice = items.slice(open.from + 1, to + 1);
      runs.push({ ...open, to, quiet: isQuiet(slice) });
    } else if (other) {
      runs.push(null);
    }
    open = null;
    other = false;
  };
  items.forEach((item, at) => {
    if (item.kind !== 'user') {
      if (open === null) other = true;
      return;
    }
    close(at - 1);
    const run = runKeyOf(item);
    if (run === null) other = true;
    else open = { user: item, kind: run.kind, key: run.key, from: at };
  });
  close(items.length - 1);

  const dropped: [number, number][] = [];
  const folds = new Map<string, QuietFold>();
  let block: Run[] = [];
  const flush = (): void => {
    const last = block.at(-1);
    if (last !== undefined && block.length >= 2) {
      const earlier = block.slice(0, -1);
      for (const run of earlier) dropped.push([run.from, run.to]);
      folds.set(last.user.id, {
        kind: last.kind,
        earlier: earlier.map((run) => ({
          id: run.user.id,
          at: run.user.at,
          answer: answerOf(items, run.from, run.to),
        })),
        since: block[0]?.user.at ?? last.user.at,
        count: block.length,
      });
    }
    block = [];
  };
  for (const run of runs) {
    if (run === null || !run.quiet) {
      flush();
      continue;
    }
    if (block.length > 0 && block[0]?.key !== run.key) flush();
    block.push(run);
  }
  flush();
  if (dropped.length === 0) return { items, folds: NO_FOLDS };
  const kept: Item[] = [];
  let range = 0;
  items.forEach((item, at) => {
    while (range < dropped.length && (dropped[range]?.[1] ?? -1) < at) range++;
    const [from, to] = dropped[range] ?? [-1, -1];
    if (at >= from && at <= to) return;
    const fold = item.kind === 'user' ? folds.get(item.id) : undefined;
    kept.push(fold === undefined || item.kind !== 'user' ? item : headOf(item, fold));
  });
  return { items: kept, folds };
}

// -------------------------------------------------------------------- steps

export type StepKind = 'step' | 'ask' | 'thought';

/** One row of an opened turn's work, and what stands behind it. */
// ------------------------------------------------- words between the steps

/** Words said between steps stand as a message of their own past this length. */
export const ASIDE_MAX = 160;

const asides = new WeakMap<Item, Item>();
const said = new WeakSet<object>();

/** Words the agent said between its steps, drawn among them (made by `withAsides`). */
export function isAside(item: Item): boolean {
  return said.has(item);
}

/**
 * What a thought's row says in place of its name, or `undefined` for the row's own words.
 * While its turn runs a thought reads as its first line. Once the turn is settled (`settled`)
 * the model's working notes never stand on a closed row: the row says "Thought for 4 s" in the
 * app's words, and opening it is the only way to read them. Words the agent said between its
 * steps are its own, to the person, and keep their line. `text`: its words as they stand now,
 * when they grow beside the list.
 */
export function thoughtLine(item: Item, settled: boolean, text?: string): string | undefined {
  if (item.kind !== 'reasoning') return undefined;
  if (settled && !isAside(item)) return undefined;
  return firstLine(text ?? item.text);
}

/** The first line of words, as a row says them. */
export function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? '';
}

/** Words that say nothing a step does not ("Done.", "OK", "Next"): three words at most. */
export function isTrivialAside(item: Item): boolean {
  return isAside(item) && plain((item as { text: string }).text).split(' ').length <= 3;
}

/**
 * Whether words said in the middle of a turn are an aside: short and not a question. A
 * longer message tells the person something and stands; so does a question.
 */
export function speaksAside(text: string): boolean {
  const words = text.trim();
  return words.length <= ASIDE_MAX && !words.includes('?') && !words.includes('¿');
}

function asideOf(item: Extract<Item, { kind: 'text' }>): Item {
  const cached = asides.get(item);
  if (cached !== undefined) return cached;
  const aside: Item = {
    id: item.id,
    seq: item.seq,
    turnId: item.turnId,
    at: item.at,
    kind: 'reasoning',
    text: item.text,
    streaming: item.streaming,
    durationMs: null,
  };
  said.add(aside);
  asides.set(item, aside);
  return aside;
}

/**
 * Inside one turn, only what the agent says last is its answer. Short words it said between
 * its steps become part of its work: they fold behind the turn's one line with the steps
 * around them and, opened, read as a quiet line among them, never as a message of their own.
 * In the turn still running (`running`), its newest words are said on the live line until
 * the turn ends; they become its answer then if nothing came after them.
 * Returns the same list when nothing changed.
 */
export function withAsides(items: readonly Item[], running: boolean): readonly Item[] {
  const ended = new Set<string>();
  const lastWords = new Map<string, Item>();
  let lastTurn: string | null = null;
  for (const item of items) {
    if (item.turnId === null) continue;
    lastTurn = item.turnId;
    if (item.kind === 'turnEnd') ended.add(item.turnId);
    // Words that said the notification again were that turn's last: none of its others is.
    if (hasWords(item) || toldAgain.has(item)) lastWords.set(item.turnId, item);
  }
  const live = running && lastTurn !== null && !ended.has(lastTurn) ? lastTurn : null;
  let changed = false;
  const out = items.map((item) => {
    if (item.kind !== 'text' || item.turnId === null || !hasWords(item)) return item;
    if (item.turnId !== live && lastWords.get(item.turnId) === item) return item;
    if (!speaksAside(item.text)) return item;
    changed = true;
    return asideOf(item);
  });
  return changed ? out : items;
}

export interface StepEntry {
  readonly kind: StepKind;
  /** The step the row stands for: the one that worked, the last time it was done, the last ask. */
  readonly node: WorkNode;
  /** Behind it, in order: the same act done before it, the tries that failed, the asks before. */
  readonly earlier: readonly WorkNode[];
  /** How many times the same act was done in a row (1 when once). */
  readonly times: number;
  /** Tries that failed before it worked, or asks before the one that settled it. */
  readonly tries: number;
}

/** The same act on the same thing, as a key: `null` for what never merges. */
export type KeyOf = (node: WorkNode) => string | null;

const blankThought = (node: WorkNode): boolean =>
  node.item.kind === 'reasoning' && node.item.text.trim() === '' && !node.item.streaming;

const outcomeOf = (node: WorkNode): string =>
  node.item.kind === 'tool' ? (node.stopped === true ? 'stopped' : node.item.tool.status) : 'x';

const askKey = (node: WorkNode): string | null =>
  node.item.kind === 'request'
    ? `${node.item.request.type}:${node.item.request.title.trim()}`
    : null;

/**
 * The rows of an opened group: a thought with nothing in it is no row; an ask is one row
 * however many times it was put (the last one says how it ended); a try that failed before
 * the same act worked is behind the one that worked; the same act on the same thing in a
 * row is one row with a count. A step with sub-steps, a plan and a running step stand alone.
 */
export function shapeSteps(nodes: readonly WorkNode[], keyOf: KeyOf): StepEntry[] {
  const list = nodes.filter((node) => !blankThought(node) && !isTrivialAside(node.item));
  const behind = new Map<WorkNode, WorkNode[]>();
  const absorbed = new Set<WorkNode>();
  const hold = (into: WorkNode, node: WorkNode): void => {
    absorbed.add(node);
    const earlier = behind.get(into);
    if (earlier === undefined) behind.set(into, [node]);
    else earlier.push(node);
  };

  // An ask is one row: the last one put, the ones before it behind it.
  const lastAsk = new Map<string, WorkNode>();
  for (const node of list) {
    const key = askKey(node);
    if (key !== null) lastAsk.set(key, node);
  }
  for (const node of list) {
    const key = askKey(node);
    const last = key === null ? undefined : lastAsk.get(key);
    if (last !== undefined && last !== node) hold(last, node);
  }

  const keys = new Map<WorkNode, string | null>();
  const keyOfNode = (node: WorkNode): string | null => {
    if (!keys.has(node)) {
      const plain = node.item.kind === 'tool' && node.children.length === 0;
      keys.set(node, plain ? keyOf(node) : null);
    }
    return keys.get(node) ?? null;
  };

  // A try that failed while an ask waited for the answer the person then gave failed for want
  // of that answer: it is part of the ask, behind its row, never a failure of its own; so is
  // the asked act done in the meantime, which is said once, after the ask. The ask's span
  // runs from the failed tries right before its first time to its last.
  const failedTry = (node: WorkNode): boolean =>
    node.item.kind === 'tool' &&
    node.item.tool.status === 'failed' &&
    node.stopped !== true &&
    node.children.length === 0;
  // An act the person denied did nothing: it is part of its ask as well, behind the ask's row,
  // which says the denial and what the person said instead. It is the act right before the
  // ask or between its times, or, from a tool that reports it later, the one right after.
  const deniedAct = (node: WorkNode): boolean =>
    node.item.kind === 'tool' && node.item.tool.status === 'denied' && node.children.length === 0;
  for (const [key, last] of lastAsk) {
    if (last.item.kind !== 'request' || last.item.request.state !== 'answered') continue;
    const { request } = last.item;
    const approval = request.type === 'approval';
    const choice = request.choices.find((entry) => entry.id === request.answeredWith);
    const refused = approval && (choice?.role === 'deny' || choice?.dismisses === true);
    const first = list.findIndex((node) => askKey(node) === key);
    let start = first;
    for (let at = first - 1; at >= 0; at--) {
      const node = list[at] as WorkNode;
      if (node.item.kind === 'reasoning') continue;
      if (!failedTry(node) && !(approval && deniedAct(node))) break;
      start = at;
    }
    const end = list.indexOf(last);
    const after = new Set(
      list
        .slice(end + 1)
        .filter((node) => node.item.kind === 'tool' && node.item.tool.status === 'done')
        .map(keyOfNode)
        .filter((key) => key !== null),
    );
    for (let at = start; at < end; at++) {
      const node = list[at] as WorkNode;
      const done =
        node.item.kind === 'tool' &&
        node.item.tool.status === 'done' &&
        after.has(keyOfNode(node) ?? '');
      if (failedTry(node) || done || (approval && deniedAct(node))) hold(last, node);
    }
    if (refused) {
      for (let at = end + 1; at < list.length; at++) {
        const node = list[at] as WorkNode;
        if (node.item.kind === 'reasoning') continue;
        if (deniedAct(node) && !absorbed.has(node)) hold(last, node);
        break;
      }
    }
    // Behind the row, in the order they happened.
    const order = new Map(list.map((node, at) => [node, at]));
    behind.get(last)?.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  }

  // A try that failed is behind the same act that worked after it.
  list.forEach((node, at) => {
    if (node.item.kind !== 'tool' || node.item.tool.status !== 'failed' || node.stopped === true)
      return;
    if (absorbed.has(node)) return;
    const key = keyOfNode(node);
    if (key === null) return;
    for (let next = at + 1; next < list.length; next++) {
      const later = list[next] as WorkNode;
      if (
        later.item.kind === 'tool' &&
        later.item.tool.status === 'done' &&
        keyOfNode(later) === key
      ) {
        hold(later, node);
        return;
      }
    }
  });

  const entries: StepEntry[] = [];
  for (const node of list) {
    if (absorbed.has(node)) continue;
    const earlier = behind.get(node) ?? [];
    const kind: StepKind =
      node.item.kind === 'request' ? 'ask' : node.item.kind === 'reasoning' ? 'thought' : 'step';
    const entry: StepEntry = {
      kind,
      node,
      earlier,
      times: 1,
      // An ask counts the times it was put before; the tries behind it are not asks.
      tries:
        kind === 'ask'
          ? earlier.filter((other) => other.item.kind === 'request').length
          : earlier.length,
    };
    // The same act on the same thing, right after: one row with a count.
    const previous = entries.at(-1);
    const key = kind === 'step' ? keyOfNode(node) : null;
    if (
      previous !== undefined &&
      previous.kind === 'step' &&
      key !== null &&
      keyOfNode(previous.node) === key &&
      outcomeOf(previous.node) === outcomeOf(node) &&
      node.item.kind === 'tool' &&
      node.item.tool.status !== 'running'
    ) {
      entries[entries.length - 1] = {
        kind: 'step',
        node,
        earlier: [...previous.earlier, previous.node, ...earlier],
        times: previous.times + 1,
        tries: previous.tries + earlier.length,
      };
      continue;
    }
    entries.push(entry);
  }
  return foldCycles(entries, (entry) =>
    entry.kind === 'step' && entry.tries === 0
      ? (() => {
          const key = keyOfNode(entry.node);
          return key === null ? null : `${key}|${outcomeOf(entry.node)}`;
        })()
      : entry.kind === 'thought' && entry.node.item.kind === 'reasoning'
        ? `said|${plain(entry.node.item.text)}`
        : null,
  );
}

/**
 * The same few rows repeated in turn (scroll, wait, scroll, wait …) read once, each with how
 * many times it was done: the latest of each stands, the ones before it behind it. A cycle
 * of two to four rows counts once it has come round twice.
 */
function foldCycles(
  entries: readonly StepEntry[],
  keyOfEntry: (entry: StepEntry) => string | null,
): StepEntry[] {
  const keys = entries.map(keyOfEntry);
  const out: StepEntry[] = [];
  let at = 0;
  while (at < entries.length) {
    let best = 0;
    let span = 0;
    for (let period = 2; period <= 4; period++) {
      const unit = keys.slice(at, at + period);
      if (unit.length < period || unit.some((key) => key === null)) continue;
      if (new Set(unit).size !== period) continue;
      let length = period;
      while (at + length < keys.length && keys[at + length] === keys[at + length - period]) {
        length += 1;
      }
      if (length >= period * 2 && length > span) {
        best = period;
        span = length;
      }
    }
    if (best === 0) {
      out.push(entries[at] as StepEntry);
      at += 1;
      continue;
    }
    for (let phase = 0; phase < best; phase++) {
      const round: StepEntry[] = [];
      for (let index = at + phase; index < at + span; index += best) {
        round.push(entries[index] as StepEntry);
      }
      const last = round.at(-1) as StepEntry;
      out.push({
        ...last,
        earlier: round.flatMap((entry, index) =>
          index === round.length - 1 ? [...entry.earlier] : [...entry.earlier, entry.node],
        ),
        times: round.reduce((sum, entry) => sum + entry.times, 0),
        tries: round.reduce((sum, entry) => sum + entry.tries, 0),
      });
    }
    at += span;
  }
  return out;
}

/**
 * A step of the agent's browser that its tool did not mark as one (some tools report every
 * call of the app's own toolsets alike): it takes the browser's glyph all the same.
 */
export function browsesUnmarked(node: WorkNode): boolean {
  return (
    node.item.kind === 'tool' &&
    node.item.tool.category !== 'browser' &&
    ownCall(node.item.tool.name)?.toolset === 'browser'
  );
}

/** The time a row stands for: its own step's and the ones behind it, summed. */
export function entryMs(entry: StepEntry): number {
  let total = 0;
  for (const node of [...entry.earlier, entry.node]) {
    if (node.item.kind !== 'tool') continue;
    const { startedAt, endedAt } = node.item.tool;
    if (endedAt !== null) total += Math.max(0, endedAt - startedAt);
  }
  return total;
}

// ------------------------------------------------------------- what was done

/** What kind of thing a step did, for the one line a closed group is. */
export type ActKind =
  | 'browse'
  | 'fetch'
  | 'edit'
  | 'read'
  | 'run'
  | 'search'
  | 'memory'
  | 'remember'
  | 'routines'
  | 'watches'
  | 'team'
  | 'plan'
  | 'app'
  | 'other'
  | 'think';

export interface Act {
  readonly kind: ActKind;
  /** What it was done to, when the step says it: a site, a file, a command, an agent. */
  readonly thing: string | null;
  /** For `app` and `other`: the step's own name, which is its phrase. */
  readonly label?: string;
}

const leafOf = (path: string): string => {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? path;
};

const inputField = (tool: ToolCall, field: string): unknown => {
  if (tool.detail?.type !== 'generic') return undefined;
  try {
    const value: unknown = JSON.parse(tool.detail.input);
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)[field]
      : undefined;
  } catch {
    return undefined;
  }
};

const isAppTool = (name: string): boolean => {
  const trimmed = name.trim();
  return trimmed.startsWith(CONNECTED_APP_PREFIX) || trimmed.includes(`__${CONNECTED_APP_PREFIX}`);
};

/**
 * What a step did, for the summary of its group; `null` for a step the conversation says
 * elsewhere (an ask, a notification, a message to another agent: each has its own card or
 * line). `label` names a tool the app does not know in its own words.
 */
export function actOf(node: WorkNode, label: (tool: ToolCall) => string): Act | null {
  const { item } = node;
  if (item.kind === 'reasoning')
    return item.text.trim() === '' || isAside(item) ? null : { kind: 'think', thing: null };
  if (item.kind === 'plan') return { kind: 'plan', thing: null };
  if (item.kind === 'request') return null;
  const { tool } = item;
  // An act the person denied did nothing: its ask, or its own row, says so.
  if (tool.status === 'denied') return null;
  const own = ownCall(tool.name);
  if (own !== null) {
    switch (own.toolset) {
      case 'browser': {
        if (own.tool === 'ask_person') return null;
        if (own.tool === 'navigate') {
          const action = inputField(tool, 'action');
          if (action === undefined || action === 'open' || action === 'goto') {
            return { kind: 'browse', thing: siteOf(inputField(tool, 'url')) };
          }
        }
        return { kind: 'browse', thing: null };
      }
      case 'person':
        return null;
      case 'memory':
        return { kind: own.tool === 'remember' ? 'remember' : 'memory', thing: null };
      case 'routines':
        // Its end is a line of its own, right above the agent's last words.
        if (own.tool === 'end_routine') return null;
        return { kind: 'routines', thing: null };
      case 'watches':
        // Its end, too, is a line of its own (`watch-duties.ts` ended).
        if (own.tool === 'stop_watch') return null;
        // A watch it started is named: the turn's line reads "Started watching Score".
        if (tool.status === 'done' && own.tool.startsWith('watch_')) {
          const name = inputField(tool, 'name');
          const started =
            typeof name === 'string' && name.trim() !== ''
              ? name.trim()
              : own.tool === 'watch_address'
                ? siteOf(inputField(tool, 'url'))
                : null;
          if (started !== null) return { kind: 'watches', thing: started };
        }
        return { kind: 'watches', thing: null };
      case 'agents':
        // A message or a task handed over is its own card, said once there.
        if (own.tool === 'send_message' || own.tool === 'assign') return null;
        // Tidying what has ended is work on the team's watches and routines, not a conversation.
        if (own.tool === 'remove_ended') return { kind: 'watches', thing: null };
        return { kind: 'team', thing: null };
      case 'plan':
        // The plan is a card of its own, right under this line.
        return own.tool === 'plan' ? null : { kind: 'plan', thing: null };
      case 'code':
        // So is the work it hands to Code.
        return null;
      default:
        return { kind: 'other', thing: null, label: label(tool) };
    }
  }
  if (isAppTool(tool.name)) return { kind: 'app', thing: null, label: label(tool) };
  const { detail } = tool;
  switch (tool.category) {
    case 'edit':
      return { kind: 'edit', thing: detail?.type === 'edit' ? leafOf(detail.path) : null };
    case 'read':
      return { kind: 'read', thing: detail?.type === 'read' ? leafOf(detail.path) : null };
    case 'command': {
      const command = detail?.type === 'command' ? detail.command : tool.title;
      const line = command.replace(/\s+/g, ' ').trim();
      return { kind: 'run', thing: line === '' ? null : line };
    }
    case 'search':
      return {
        kind: 'search',
        thing: detail?.type === 'search' ? searchWords(detail.query) : null,
      };
    case 'fetch':
      return { kind: 'fetch', thing: detail?.type === 'fetch' ? siteOf(detail.url) : null };
    case 'browser':
      return { kind: 'browse', thing: null };
    case 'todo':
      return { kind: 'plan', thing: null };
    case 'agent':
      return { kind: 'team', thing: null };
    default:
      return { kind: 'other', thing: null, label: label(tool) };
  }
}

/** One part of the line: a kind of act and the distinct things it touched, in order. */
export interface Phrase {
  readonly kind: ActKind;
  readonly things: readonly string[];
  /** How many steps it stands for. */
  readonly count: number;
  readonly label?: string;
}

/**
 * The acts of a group as phrases, in the order they first happened: one per kind (one per
 * name for a tool the app does not know), each with the things it touched, said once. A
 * thought is a phrase only when nothing else was done.
 */
export function phrasesOf(acts: readonly (Act | null)[]): Phrase[] {
  const byKey = new Map<
    string,
    { kind: ActKind; things: string[]; count: number; label?: string }
  >();
  for (const act of acts) {
    if (act === null) continue;
    const key = act.kind === 'app' || act.kind === 'other' ? `${act.kind}:${act.label}` : act.kind;
    let phrase = byKey.get(key);
    if (phrase === undefined) {
      phrase = {
        kind: act.kind,
        things: [],
        count: 0,
        ...(act.label === undefined ? {} : { label: act.label }),
      };
      byKey.set(key, phrase);
    }
    phrase.count += 1;
    if (act.thing !== null && !phrase.things.includes(act.thing)) phrase.things.push(act.thing);
  }
  const all = [...byKey.values()];
  const done = all.filter((phrase) => phrase.kind !== 'think');
  return done.length > 0 ? done : all;
}

/** The site the steps were on at each step: the last page opened before it, in the group. */
export function sitesAlong(nodes: readonly WorkNode[]): ReadonlyMap<WorkNode, string> {
  const sites = new Map<WorkNode, string>();
  let site: string | null = null;
  for (const node of nodes) {
    if (node.item.kind === 'tool') {
      const own = ownCall(node.item.tool.name);
      if (own?.toolset === 'browser' && own.tool === 'navigate') {
        const opened = siteOf(inputField(node.item.tool, 'url'));
        if (opened !== null) site = opened;
      }
      if (site !== null && (own?.toolset === 'browser' || node.item.tool.category === 'browser')) {
        sites.set(node, site);
      }
    }
  }
  return sites;
}

// -------------------------------------------------------------------- retry

/**
 * The last turn, when a routine started it and it did not end well: what Retry runs again (the
 * routine, as its own run). `null` when the last turn ended well or was not a routine's.
 */
export function routineRetryOf(
  items: readonly Item[],
): { readonly turnId: string; readonly routineId: string } | null {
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
    const origin = item.origin ?? null;
    return origin?.kind === 'routine' ? { turnId, routineId: origin.routineId } : null;
  }
  return null;
}

// ------------------------------------------------------------------ one act once

/** The request a row of the conversation stands for, settled or not: its own, or a notice's. */
export type AskOf = (item: Item) => PersonRequest | null;

const ownRequest: AskOf = (item) => (item.kind === 'request' ? item.request : null);

/**
 * The request a row stands for in an agent's room: its own, or, for a notice that carries an
 * approval answered after its call returned, that approval as it was settled.
 */
export function askOfQuestions(questions: Readonly<Record<string, AgentQuestion>>): AskOf {
  return (item) => {
    if (item.kind === 'request') return item.request;
    if (item.kind !== 'notice' || item.notice.subject?.kind !== 'question') return null;
    const question = questions[item.notice.subject.id];
    if (question?.kind !== 'approval' || question.request == null) return null;
    return {
      ...question.request,
      state: question.state === 'answered' ? 'answered' : 'pending',
      answeredWith: question.answer,
    };
  };
}

/** The site an ask the person allowed (once or always) asked to open; `null` for any other. */
function allowedSite(request: PersonRequest): string | null {
  if (request.state !== 'answered' || request.type !== 'approval') return null;
  const role = request.choices.find((choice) => choice.id === request.answeredWith)?.role;
  if (role !== 'allow' && role !== 'allowAlways') return null;
  return siteOf(request.address ?? null);
}

/** The site a browser step opened: a page it went to, or a tab it opened on an address. */
function openedSite(item: Item): string | null {
  if (item.kind !== 'tool' || item.tool.status !== 'done') return null;
  const own = ownCall(item.tool.name);
  if (own?.toolset !== 'browser' || item.tool.detail?.type !== 'generic') return null;
  let input: { url?: unknown; action?: unknown };
  try {
    input = JSON.parse(item.tool.detail.input || '{}') as { url?: unknown; action?: unknown };
  } catch {
    return null;
  }
  if (own.tool === 'navigate' || (own.tool === 'tabs' && input.action === 'new')) {
    return siteOf(input.url ?? null);
  }
  return null;
}

/** What draws nothing between an ask and the act it allowed. */
const drawsNothing = (item: Item): boolean =>
  (item.kind === 'turnEnd' && item.summary.status === 'completed') ||
  (item.kind === 'reasoning' && !item.streaming && item.text.trim() === '') ||
  (item.kind === 'user' && item.origin?.kind === 'answer' && approvalAnswered(item.text));

/**
 * One act once: an ask the person allowed already says the page was opened ("Allowed once ·
 * Open shop.test?"), so the very act it allowed, on the same site, is not drawn again: opened
 * right under it (after a late answer), or the call right above it that waited on it and went
 * through once allowed (it was still running when the ask was put). A step that failed still
 * shows, and so does any other step. `askOf` reads the request a row stands for (a notice
 * that carries a late answer has one too). Returns the same list when nothing was dropped.
 */
export function withoutActTwice(
  items: readonly Item[],
  askOf: AskOf = ownRequest,
): readonly Item[] {
  const dropped = new Set<number>();
  items.forEach((item, at) => {
    const request = askOf(item);
    const site = request === null ? null : allowedSite(request);
    if (site === null) return;
    for (let before = at - 1; before >= 0; before--) {
      const call = items[before];
      if (call === undefined || drawsNothing(call)) continue;
      const waited = call.kind === 'tool' && (call.tool.endedAt ?? 0) >= item.at;
      if (waited && openedSite(call) === site) dropped.add(before);
      break;
    }
    for (let next = at + 1; next < items.length; next++) {
      const after = items[next];
      if (after === undefined || drawsNothing(after)) continue;
      if (openedSite(after) === site) dropped.add(next);
      return;
    }
  });
  return dropped.size === 0 ? items : items.filter((_, at) => !dropped.has(at));
}

/**
 * A search as a person reads it: the words of its pattern without the pattern's own signs
 * ("greet(" is "greet", "\bfoo\s*bar" is "foo bar"); `null` when nothing readable is left.
 */
export function searchWords(query: string): string | null {
  const words = query
    .replace(/\\[a-zA-Z]/g, ' ')
    .replace(/[^\p{L}\p{N}_.\-/' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return words === '' ? null : words;
}
