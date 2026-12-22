/**
 * What a thread's start looks like from Send until its tool answers: the steps
 * of making its copy of the project, then the tool starting. The host reports
 * one step at a time (`ThreadWorkspace.step`); this keeps them in the order
 * they came, per thread, so the screen can list the ones done above the one
 * running. Pure: `prep-store.ts` keeps the logs and follows the host.
 */

import { isBeingMade, type ThreadWorkspace, type WorkspaceStep } from '../../../shared/code';
import type { Item, QueuedMessage, Thread } from '../../../shared/sessions';
import type { Starting } from './state';

/** A line of the list: a step of the copy, or the tool starting. */
export type StartStep = WorkspaceStep | 'tool';

export interface StartLine {
  readonly step: StartStep;
  readonly state: 'done' | 'running';
  /** When the step began: a running one counts its seconds from here. */
  readonly since: number;
}

export interface StartLog {
  readonly steps: readonly { readonly step: WorkspaceStep; readonly at: number }[];
  /** When the copy was ready and the tool was asked to start; null while it is made. */
  readonly readyAt: number | null;
}

/** The log after one more reading of the thread's workspace. Null: nothing to keep. */
export function withWorkspace(
  log: StartLog | null,
  workspace: ThreadWorkspace,
  now: number,
): StartLog | null {
  if (workspace.kind !== 'worktree') return null;
  if (workspace.state === 'failed') return null;
  if (isBeingMade(workspace)) {
    const step = workspace.step;
    // A thread that prepares again (after a failure) starts its list over.
    const steps = log === null || log.readyAt !== null ? [] : log.steps;
    if (step === null || steps.at(-1)?.step === step) {
      return log !== null && log.readyAt === null ? log : { steps, readyAt: null };
    }
    return { steps: [...steps, { step, at: now }], readyAt: null };
  }
  // Handed over: only a start that was seen being made keeps its list, until the tool answers.
  if (log === null || log.readyAt !== null) return log;
  return { steps: log.steps, readyAt: now };
}

/**
 * Between the copy being ready and the tool's turn being reported as running
 * there is a moment with neither: the list stays through it, for this long at most.
 */
export const HANDOVER_MS = 5000;

/** Whether the copy was handed to the tool a moment ago and its turn is not reported yet. */
export function handingOver(log: StartLog | null, busy: boolean, now: number): boolean {
  return log !== null && log.readyAt !== null && !busy && now - log.readyAt < HANDOVER_MS;
}

/** Whether the thread shows nothing but what the person wrote: its tool has not answered. */
export function unanswered(items: readonly Item[]): boolean {
  return items.length > 0 && items.every((item) => item.kind === 'user');
}

/**
 * The lines to draw under the first message: the copy's steps while it is
 * made, then the tool starting, each done but the last. Empty when there is
 * nothing to say (the tool answered, the start failed, the thread is idle).
 * `handing`: the copy was just handed over, see `handingOver`.
 */
export function startLines(
  log: StartLog | null,
  workspace: ThreadWorkspace | undefined,
  busy: boolean,
  startedAt: number,
  handing = false,
): readonly StartLine[] {
  const preparing = workspace !== undefined && isBeingMade(workspace);
  if (!preparing && !busy && !handing) return [];
  const steps = log?.steps ?? [];
  const lines: StartLine[] = steps.map((entry, index) => ({
    step: entry.step,
    state: preparing && index === steps.length - 1 ? 'running' : 'done',
    since: entry.at,
  }));
  if (preparing) {
    // Before the first report arrives the copy is already being made.
    if (lines.length === 0) lines.push({ step: 'worktree', state: 'running', since: startedAt });
    return lines;
  }
  lines.push({ step: 'tool', state: 'running', since: log?.readyAt ?? startedAt });
  return lines;
}

/**
 * The messages written while the copy is made, as the queue above the composer lists them. One
 * that is in the conversation already (the first to go when a thread comes back) is said there.
 */
export function waitingMessages(
  workspace: ThreadWorkspace | undefined,
  items: readonly Item[] = [],
): readonly QueuedMessage[] {
  if (workspace === undefined || !isBeingMade(workspace)) return NONE;
  const waiting = workspace.pending?.next ?? NONE;
  const gone = waiting.filter(({ id }) => items.some((item) => item.id === id));
  return gone.length === 0 ? waiting : waiting.filter((one) => !gone.includes(one));
}
const NONE: readonly QueuedMessage[] = [];

/** The message a Send started a thread with, as the item it will be in the conversation. */
export function startedItem(begun: Starting): Item {
  return {
    id: begun.ids.itemId,
    seq: 0,
    turnId: begun.ids.turnId,
    at: begun.at,
    kind: 'user',
    text: begun.text,
    attachments: begun.attachments,
  };
}

/**
 * The thread's first message while its conversation does not have it yet: the one that waits for
 * the copy, or the one it was just started with here. Under the ids it will have, where the
 * window made them: the item that comes is then the very same one.
 */
export function firstMessage(
  thread: Pick<Thread, 'id' | 'createdAt'>,
  workspace: ThreadWorkspace | undefined,
  begun: Starting | null,
): Item | null {
  const pending = workspace?.pending ?? null;
  // A thread that comes back to its folder has only what was written meanwhile, no first message.
  if (pending !== null && (pending.text.trim() !== '' || pending.attachments.length > 0)) {
    return {
      id: pending.drawn?.itemId ?? `pending:${thread.id}`,
      seq: 0,
      turnId: pending.drawn?.turnId ?? null,
      at: workspace?.activeAt ?? thread.createdAt,
      kind: 'user',
      text: pending.text,
      attachments: pending.attachments,
    };
  }
  return begun !== null && begun.threadId === thread.id ? startedItem(begun) : null;
}

/** The first message as it was last drawn, and in which thread. */
export interface KeptFirst {
  readonly threadId: string;
  readonly item: Item;
}

const isPersons = (item: Item): boolean => item.kind === 'user';

/**
 * The first message to go on drawing, from one picture to the next. The host may say that nothing
 * waits any more a moment before the window has the message in its conversation: until then the one
 * that was drawn stays. Null once a message of the person's is there.
 */
export function keepFirst(
  kept: KeptFirst | null,
  threadId: string,
  items: readonly Item[],
  first: Item | null,
): KeptFirst | null {
  if (items.some(isPersons)) return null;
  if (first !== null) return { threadId, item: first };
  return kept?.threadId === threadId ? kept : null;
}

/**
 * What the thread draws: its conversation, with the first message at its end until it is in it.
 * Never both. A line of the app's can come before it (a setup that failed, files left behind).
 */
export function itemsShown(items: readonly Item[], first: Item | null): readonly Item[] {
  return first === null || items.some(isPersons) ? items : [...items, first];
}

/** The turn a message that waits for its copy is drawn in, so the list under it has a place. */
export function pendingTurn(threadId: string): string {
  return `starting:${threadId}`;
}

/**
 * The thread's items while it starts: the message that waits for the copy
 * takes a turn of its own, as it will have once sent, so the timeline draws
 * the row under it. The same list otherwise.
 */
export function startingItems(items: readonly Item[], threadId: string): readonly Item[] {
  if (!items.some((item) => item.turnId === null && item.id.startsWith('pending:'))) return items;
  const turnId = pendingTurn(threadId);
  return items.map((item) =>
    item.turnId === null && item.id.startsWith('pending:') ? { ...item, turnId } : item,
  );
}
