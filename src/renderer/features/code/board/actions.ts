/**
 * What moves a thread on from its line on the board, and the key to the next one that waits.
 * Each act is the same one its own screen has, reached without opening it: the git action's plan
 * is read when it is pressed, the pull request's merge asks as its panel does.
 */
import type { CheckRun, PullRequestSummary, RepoRef } from '../../../../shared/hosting';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { getSetting } from '../../../lib/settings';
import { confirm } from '../../../ui/ConfirmDialog';
import { toast } from '../../../ui/Toast';
import { shell } from '../../shell';
import { failureOf, outcomeText } from '../../ship/labels';
import { hostFailure } from '../../ship/pr/model';
import { runShip, setThreadSummary } from '../../ship/store';
import { shipStrings } from '../../ship/strings';
import { openThread } from '../actions';
import { activeThreadId, codeData } from '../state';
import { activeThread, panel } from '../workbench';
import { failed, messageOf, send, titleOfThread } from './home';
import { type Cursor, cursorOf, type Line, nextNeed } from './model';
import { boardNow } from './store';
import { boardStrings } from './strings';

const words = () => currentStrings(boardStrings);
const shipWords = () => currentStrings(shipStrings);

// ---------------------------------------------------------- the agent's part

/** The last message of the person goes again, as "Try again" does under a failed turn. */
export async function tryAgain(threadId: string): Promise<void> {
  try {
    const page = await host.call('sessions.items', { threadId, beforeSeq: null, limit: 200 });
    const message = page.items.findLast((item) => item.kind === 'user');
    if (message === undefined || message.kind !== 'user') {
      openThread(threadId);
      return;
    }
    await host.call('sessions.send', {
      threadId,
      text: message.text,
      attachments: [...message.attachments],
      whenBusy: 'auto',
    });
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

export async function makeFolderAgain(threadId: string): Promise<void> {
  try {
    await host.call('code.resolveWorkspace', { threadId, workspace: 'worktree' });
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

export async function sendChecks(threadId: string, turnId: string): Promise<void> {
  try {
    await host.call('checks.send', { threadId, turnId });
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

export async function finishMerge(threadId: string): Promise<void> {
  try {
    await send(threadId, words().finishRequest);
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

/** Checks of one pull request whose log goes to the agent; the rest are named. */
const LOGS = 2;
const LOG_TAIL = 5000;

async function failingText(repo: RepoRef, number: number, runs: readonly CheckRun[]) {
  const s = shipWords();
  const parts: string[] = [];
  for (const [at, run] of runs.entries()) {
    let text = s.fixRequest(run.name, number, run.url ?? '');
    if (at < LOGS) {
      const log = await host.call('hosting.checkLog', { repo, checkId: run.id }).catch(() => null);
      const tail = log?.text.trim().slice(-LOG_TAIL) ?? '';
      if (tail !== '') text += `\n\n${s.fixLog}\n\n\`\`\`\n${tail}\n\`\`\``;
    }
    parts.push(text);
  }
  return parts.join('\n\n');
}

/** What the code host reports of a pull request goes to its thread's agent. */
export async function sendPull(line: Line, pull: PullRequestSummary): Promise<void> {
  const threadId = line.thread.id;
  const s = shipWords();
  try {
    if (line.need === 'pullConflicts') {
      await send(threadId, s.resolveRequest(pull.number, pull.baseBranch));
      return;
    }
    const detail = await host.call('hosting.pullRequest', {
      repo: pull.repo,
      number: pull.number,
    });
    if (line.need === 'pullChecks') {
      const runs = detail.checkRuns.filter((run) => run.state === 'failed');
      if (runs.length > 0) await send(threadId, await failingText(pull.repo, pull.number, runs));
      return;
    }
    const review = detail.reviews.findLast((entry) => entry.state === 'changesRequested');
    const parts: string[] = [];
    if (review !== undefined && review.body.trim() !== '') {
      parts.push(s.reviewRequest(review.author ?? s.someone, review.body.trim()));
    }
    for (const thread of detail.threads.filter((entry) => !entry.outdated).slice(0, 20)) {
      const first = thread.comments[0];
      if (first === undefined) continue;
      const where = thread.line === null ? thread.path : `${thread.path}:${thread.line}`;
      parts.push(s.commentRequest(first.author ?? s.someone, where, first.body.trim()));
    }
    if (parts.length === 0) showPull(threadId);
    else await send(threadId, parts.join('\n\n'));
  } catch (error) {
    failed(hostFailure(error, s), threadId);
  }
}

// ------------------------------------------------------------- opening things

/** Opens a thread and asks its side panel for something once the thread is the one on screen. */
function openWith(threadId: string, request: Parameters<typeof panel.open>[0]): void {
  openThread(threadId);
  let tries = 0;
  const ask = (): void => {
    if (activeThreadId() !== threadId) return;
    if (activeThread.get()?.threadId === threadId && panel.open(request)) return;
    // The screen, its panel and its tabs come one after another.
    if (++tries < 60) setTimeout(ask, 50);
  };
  ask();
}

/** The thread with everything it changed since its base, or since the last commit, beside it. */
export function reviewThread(line: Line): void {
  const committed = (line.work?.ahead ?? 0) > 0;
  openWith(line.thread.id, { kind: 'changes', scope: committed ? 'branch' : 'uncommitted' });
}

export function showPull(threadId: string): void {
  openWith(threadId, { kind: 'pull-request' });
}

// ---------------------------------------------------------------- going home

/**
 * Commits, pushes and opens the pull request, or sends what an open one lacks: whatever the git
 * action would do for this thread now. `connect` is called when the code host asks for a sign-in.
 */
export async function shipThread(threadId: string, connect: () => void): Promise<void> {
  const folder = codeData.get().workspaces.get(threadId)?.folder ?? null;
  if (folder === null) return;
  const s = shipWords();
  try {
    const plan = await host.call('git.nextStep', { folder });
    if (plan.needsConnection) {
      connect();
      return;
    }
    const ships = ['commit', 'commitPush', 'commitPushOpen', 'push', 'pushOpen', 'open'];
    if (!ships.includes(plan.action)) {
      // Something the person has to look at first (a diverged branch, conflicts).
      openThread(threadId);
      return;
    }
    const result = await runShip(folder, plan, { threadId });
    if (result === null) return;
    if (result.pullRequest !== null) setThreadSummary(threadId, result.pullRequest);
    const about = titleOfThread(threadId);
    const problem = failureOf(result, s);
    if (problem !== null) {
      failed(problem.todo === null ? problem.title : `${problem.title}. ${problem.todo}`, threadId);
      return;
    }
    const done = outcomeText(result, s);
    if (done === null) return;
    const pull = result.pullRequest;
    toast({
      text: done,
      tone: 'ok',
      ...(about === undefined ? {} : { about }),
      ...(pull === null ? {} : { action: { label: words().view, run: () => showPull(threadId) } }),
    });
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

/** Merges a pull request, after the same question its own panel asks. */
export async function mergePull(threadId: string, pull: PullRequestSummary): Promise<void> {
  const s = shipWords();
  const method = getSetting('hosting.mergeMethod');
  const word =
    method === 'merge' ? s.methodMerge : method === 'rebase' ? s.methodRebase : s.methodSquash;
  const yes = await confirm({
    title: s.mergeTitle(pull.number),
    body: s.mergeBody(
      word,
      pull.baseBranch,
      pull.headBranch,
      getSetting('hosting.deleteBranchOnMerge'),
    ),
    confirmLabel: s.merge,
  });
  if (!yes) return;
  try {
    const merged = await host.call(
      'hosting.mergePullRequest',
      { repo: pull.repo, number: pull.number, method: null, expectedHead: pull.headSha },
      { timeoutMs: 60_000 },
    );
    setThreadSummary(threadId, merged);
    toast({ text: s.didMerge(pull.number), tone: 'ok' });
  } catch (error) {
    failed(hostFailure(error, s), threadId);
  }
  // The watch looks now, so its thread and its worktree follow at once.
  host.call('hosting.nudge', { threadId }).catch(() => undefined);
}

// ---------------------------------------------------------------------- next

let cursor: Cursor | null = null;

/** The thread the key would go to now; null when nothing waits anywhere but here. */
export function upNext(): Line | null {
  return nextNeed(boardNow().needs, activeThreadId(), cursor);
}

/** Goes to the next thread that waits for the person, from anywhere in the app. */
export function goNext(): void {
  const next = upNext();
  if (next === null) {
    toast({ text: words().nothingWaits, id: 'board.next' });
    return;
  }
  cursor = cursorOf(next);
  if (getSetting('workspace.section') !== 'code') shell.showSection('code');
  openThread(next.thread.id);
}
