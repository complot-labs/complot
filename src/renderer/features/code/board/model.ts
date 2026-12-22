/**
 * Everything in progress, as lines: where each thread's work stands and what it needs next.
 * Pure functions: the screen, the sidebar's count and the key to the next one read the same
 * answer, so a number and a list never disagree.
 */
import type { ThreadWorkspace } from '../../../../shared/code';
import type { RunGroup } from '../../../../shared/code-groups';
import type { PullRequestSummary } from '../../../../shared/hosting';
import { type Thread, waitsForPerson } from '../../../../shared/sessions';
import type { ThreadWork } from '../../../../shared/work';
import { hasWork, isTheirsToTakeHome, mergedAt, openPull } from '../../../../shared/work-home';
import { type NextStep, nextOfSummary } from '../../ship/pr/next';
import { activityOf, attentionOf } from '../derive';
import type { PullRequestGlyph } from '../state';

export { hasWork, mergedAt } from '../../../../shared/work-home';

/** Why a thread waits for the person. */
export type Need =
  /** A question, an approval or a plan. */
  | 'ask'
  /** Its last turn failed. */
  | 'failed'
  /** Its copy of the project could not be made, or is gone. */
  | 'folder'
  /** A merge or a rebase was left half done in its worktree. */
  | 'unfinished'
  /** The project's own checks failed after its last turn. */
  | 'checks'
  | 'pullConflicts'
  | 'pullChecks'
  | 'pullReview';

export type Stage = 'needs' | 'ready' | 'pull' | 'working' | 'merged';

export interface Line {
  readonly thread: Thread;
  readonly workspace: ThreadWorkspace | undefined;
  readonly work: ThreadWork | undefined;
  readonly stage: Stage;
  readonly need: Need | null;
  /** Of one with an open pull request: its next step, by the rules of the pull request's own card. */
  readonly step: NextStep | null;
  /** It has an open pull request, read already or not (the code host may not be connected yet). */
  readonly linked: boolean;
  /** What its place in the list goes by: when it began to wait, when it was last worked in. */
  readonly at: number;
}

/** One request on several tools, once none of its runs works or asks: they are compared together. */
export interface GroupLine {
  readonly group: RunGroup;
  readonly at: number;
}

export interface Board {
  /**
   * What waits for the person: what stopped, and what an agent started and is done with, ready to
   * go home (its `stage` stays `ready` or `pull`, and so do its words and its acts).
   */
  readonly needs: readonly Line[];
  readonly ready: readonly Line[];
  readonly compare: readonly GroupLine[];
  readonly pull: readonly Line[];
  readonly working: readonly Line[];
  readonly merged: readonly Line[];
}

export interface BoardInput {
  readonly threads: ReadonlyMap<string, Thread>;
  readonly workspaces: ReadonlyMap<string, ThreadWorkspace>;
  readonly works: ReadonlyMap<string, ThreadWork>;
  readonly groups: ReadonlyMap<string, RunGroup>;
  /** How each thread's pull request stands, as its row in the sidebar has it. */
  readonly pullRequests: ReadonlyMap<string, PullRequestGlyph>;
  /** Threads that go on by themselves when their plan's limit resets. */
  readonly continuing: ReadonlySet<string>;
  readonly now: number;
}

/** The worktree has something its pull request does not show yet. */
function aheadOfPull(
  workspace: ThreadWorkspace | undefined,
  work: ThreadWork | undefined,
  pull: PullRequestSummary,
): boolean {
  if ((workspace?.changes ?? null) !== null) return true;
  if (work == null || work.head === null) return false;
  // Another commit there can also mean the pull request went on and the thread is behind it.
  return work.unpushed === null ? work.head !== pull.headSha : work.unpushed > 0;
}

/** The next step of the thread's open pull request; null when it has none. */
function stepOf(
  workspace: ThreadWorkspace | undefined,
  work: ThreadWork | undefined,
  now: number,
): NextStep | null {
  const pull = openPull(work);
  if (pull === null) return null;
  const loose = (workspace?.changes ?? null) !== null;
  return nextOfSummary(pull, {
    plan: aheadOfPull(workspace, work, pull) ? { action: loose ? 'commitPush' : 'push' } : null,
    // A merge that waits for the checks is no other place in the list: the line itself says it.
    waiting: false,
    now,
  });
}

/** What a thread at rest needs from the person; null when it needs nothing. */
export function needOf(
  thread: Thread,
  workspace: ThreadWorkspace | undefined,
  work: ThreadWork | undefined,
  continuing: boolean,
  now: number,
): Need | null {
  const attention = attentionOf(thread, workspace);
  if (thread.archivedAt !== null || attention === 'working') return null;
  if (waitsForPerson(thread)) return 'ask';
  if (workspace?.state === 'failed') return 'folder';
  if (thread.state === 'failed') return continuing ? null : 'failed';
  if (work === undefined) return null;
  if (work.unfinished) return 'unfinished';
  const { checks } = work;
  const failing =
    checks !== null &&
    checks.state === 'done' &&
    checks.failed.length > 0 &&
    checks.sentAt === null;
  if (failing && mergedAt(workspace, work) === null && hasWork(workspace, work)) return 'checks';
  const step = stepOf(workspace, work, now);
  if (step?.kind !== 'fix') return null;
  if (step.work.conflicts) return 'pullConflicts';
  return step.work.checks.length > 0 ? 'pullChecks' : 'pullReview';
}

const startOfDay = (now: number): number => new Date(now).setHours(0, 0, 0, 0);

/** Whether it has an open pull request: as last read, or as its link alone says. */
function isLinked(work: ThreadWork | undefined, stands: PullRequestGlyph | undefined): boolean {
  if (work?.pull != null) return work.pull.state === 'open';
  return stands !== undefined && stands !== 'merged' && stands !== 'closed';
}

function stageOf(
  thread: Thread,
  workspace: ThreadWorkspace | undefined,
  work: ThreadWork | undefined,
  linked: boolean,
  continuing: boolean,
  now: number,
): { stage: Stage; need: Need | null } | null {
  const merged = mergedAt(workspace, work);
  const today = merged !== null && merged >= startOfDay(now);
  if (thread.archivedAt !== null) return today ? { stage: 'merged', need: null } : null;
  const need = needOf(thread, workspace, work, continuing, now);
  if (need !== null) return { stage: 'needs', need };
  if (attentionOf(thread, workspace) === 'working' || continuing) {
    return { stage: 'working', need: null };
  }
  if (merged !== null) return today ? { stage: 'merged', need: null } : null;
  const step = stepOf(workspace, work, now);
  // What was done since is not on the code host yet: sending it comes first.
  if (step !== null) return { stage: step.kind === 'ship' ? 'ready' : 'pull', need: null };
  if (linked) {
    const unsent = (workspace?.changes ?? null) !== null || (work?.unpushed ?? 0) > 0;
    return { stage: unsent ? 'ready' : 'pull', need: null };
  }
  return hasWork(workspace, work) ? { stage: 'ready', need: null } : null;
}

/** The mark of what a thread needs: something failed, or it is the person's turn. */
export const markOf = (need: Need): 'failed' | 'needs' =>
  need === 'failed' || need === 'folder' || need === 'checks' || need === 'pullChecks'
    ? 'failed'
    : 'needs';

/**
 * The order in which things that wait are taken: what holds an agent up first (it asked, and
 * stands still until it is answered), and among equals the one that has waited longest. What only
 * has to go home comes last.
 */
const NEED_ORDER: Readonly<Record<Need, number>> = {
  ask: 0,
  failed: 1,
  folder: 1,
  unfinished: 1,
  checks: 1,
  pullConflicts: 2,
  pullChecks: 2,
  pullReview: 2,
};

const orderOf = (line: Line): number => (line.need === null ? 3 : NEED_ORDER[line.need]);

export const byNeed = (a: Line, b: Line): number =>
  orderOf(a) - orderOf(b) || a.at - b.at || (a.thread.id < b.thread.id ? -1 : 1);

const latest = (a: { readonly at: number }, b: { readonly at: number }): number => b.at - a.at;

export function boardOf(input: BoardInput): Board {
  const { threads, workspaces, works, groups, pullRequests, continuing, now } = input;
  const needs: Line[] = [];
  const ready: Line[] = [];
  const pull: Line[] = [];
  const working: Line[] = [];
  const merged: Line[] = [];
  const compare: GroupLine[] = [];

  /** Runs of one request, until one is kept: they are one line, not as many as there are tools. */
  const runs = new Map<string, RunGroup>();
  for (const group of groups.values()) {
    for (const run of group.runs) {
      if (run.threadId !== null && !run.kept) runs.set(run.threadId, group);
    }
  }
  const busy = new Set<string>();
  const seen = new Map<string, number>();

  for (const thread of threads.values()) {
    const workspace = workspaces.get(thread.id);
    const work = works.get(thread.id);
    const linked = isLinked(work, pullRequests.get(thread.id));
    const placed = stageOf(thread, workspace, work, linked, continuing.has(thread.id), now);
    const group = runs.get(thread.id);
    if (group !== undefined && thread.archivedAt === null) {
      const at = activityOf(thread, workspace);
      seen.set(group.id, Math.max(seen.get(group.id) ?? 0, at));
      if (placed?.stage === 'working' || placed?.need === 'ask') busy.add(group.id);
      // Only what holds a run up is said of the run itself.
      if (placed !== null && placed.need !== 'ask' && placed.stage !== 'working') continue;
    }
    if (placed === null) continue;
    const { stage, need } = placed;
    const at =
      stage === 'merged'
        ? (mergedAt(workspace, work) ?? 0)
        : need === 'ask' || need === 'failed'
          ? // What the app closed on waits since it was asked: opening the app is no news of it.
            (thread.lapsed?.at ?? thread.updatedAt)
          : activityOf(thread, workspace);
    // At work the agent has it: what its pull request asked for is not offered a second time.
    const step = stage === 'working' ? null : stepOf(workspace, work, now);
    const line: Line = { thread, workspace, work, stage, need, step, linked, at };
    const theirs = stage === 'ready' || stage === 'pull';
    if (stage === 'needs' || (theirs && isTheirsToTakeHome(thread, workspace, work))) {
      needs.push(line);
    } else if (stage === 'ready') ready.push(line);
    else if (stage === 'pull') pull.push(line);
    else if (stage === 'working') working.push(line);
    else merged.push(line);
  }
  for (const [groupId, at] of seen) {
    const group = groups.get(groupId);
    if (group !== undefined && !busy.has(groupId)) compare.push({ group, at });
  }
  return {
    needs: needs.sort(byNeed),
    ready: ready.sort(latest),
    compare: compare.sort(latest),
    pull: pull.sort(latest),
    working: working.sort(latest),
    merged: merged.sort(latest),
  };
}

/** Every part of the line as it was; its step is made anew each time, so it goes by what it says. */
const sameLine = (old: Line, line: Line): boolean =>
  (Object.keys(line) as (keyof Line)[]).every(
    (part) =>
      Object.is(old[part], line[part]) ||
      (part === 'step' && JSON.stringify(old.step) === JSON.stringify(line.step)),
  );

/**
 * The new board made of the lines there were, wherever one says what it said: a line is drawn
 * again when something of its own changed, not when another thread spoke.
 */
export function keepLines(before: Board | null, board: Board): Board {
  if (before === null) return board;
  const known = new Map<string, Line>();
  for (const list of [before.needs, before.ready, before.pull, before.working, before.merged]) {
    for (const line of list) known.set(line.thread.id, line);
  }
  const keep = (lines: readonly Line[]): readonly Line[] =>
    lines.map((line) => {
      const old = known.get(line.thread.id);
      return old !== undefined && sameLine(old, line) ? old : line;
    });
  return {
    ...board,
    needs: keep(board.needs),
    ready: keep(board.ready),
    pull: keep(board.pull),
    working: keep(board.working),
    merged: keep(board.merged),
  };
}

// ---------------------------------------------------------------------- next

/** Where the person was in the order of what waits, so a skipped one is not met again at once. */
export interface Cursor {
  readonly threadId: string;
  readonly order: number;
  readonly at: number;
}

export const cursorOf = (line: Line): Cursor => ({
  threadId: line.thread.id,
  order: orderOf(line),
  at: line.at,
});

/**
 * The thread to go to: the first one waiting after the cursor, round to the beginning. The one on
 * screen is passed over while another waits. Null when nothing waits elsewhere.
 */
export function nextNeed(
  needs: readonly Line[],
  onScreen: string | null,
  cursor: Cursor | null,
): Line | null {
  const others = needs.filter((line) => line.thread.id !== onScreen);
  if (cursor === null) return others[0] ?? null;
  const after = others.find((line) => {
    const place = cursorOf(line);
    if (place.threadId === cursor.threadId) return false;
    if (place.order !== cursor.order) return place.order > cursor.order;
    return place.at !== cursor.at ? place.at > cursor.at : place.threadId > cursor.threadId;
  });
  return after ?? others.find((line) => line.thread.id !== cursor.threadId) ?? others[0] ?? null;
}

// ------------------------------------------------------------ what moves it on

/** What takes a thread's finished work home from its line. */
export type Home =
  /** On the code host: a pull request, or the commits a pull request lacks. */
  | 'open'
  | 'push'
  /** Into its base on this computer. */
  | 'merge';

/** The ways home of a line that is ready, the usual one for this project first. */
export function waysHome(line: Line, hosted: boolean): readonly Home[] {
  const { workspace, work } = line;
  if (workspace?.kind !== 'worktree') return [];
  if (line.linked) return ['push'];
  const ways: Home[] = [];
  if (hosted) ways.push('open');
  if (work?.base != null) ways.push('merge');
  return ways;
}
