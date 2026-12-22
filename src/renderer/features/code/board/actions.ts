/**
 * What moves a thread on from its line on the board, and the key to the next one that waits.
 * Each act is the same one its own screen has, reached without opening it: the git action's plan
 * is read when it is pressed, the pull request's merge asks as its panel does.
 */

import { appMessageStrings } from '../../../../shared/app-message/message';
import { installOf } from '../../../../shared/dependencies';
import type { ShipResult } from '../../../../shared/git';
import type { PullRequestSummary } from '../../../../shared/hosting';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { getSetting } from '../../../lib/settings';
import { toast } from '../../../ui/Toast';
import { shell } from '../../shell';
import { failureOf, outcomeText } from '../../ship/labels';
import { workMessage } from '../../ship/pr/hand';
import { askMerge, mergeWhenPassed } from '../../ship/pr/merge';
import { hostFailure } from '../../ship/pr/model';
import { type NextStep, nextOf } from '../../ship/pr/next';
import { noteSent, sentOf } from '../../ship/pr/sent';
import { folderState, runShip, setThreadSummary } from '../../ship/store';
import { shipStrings } from '../../ship/strings';
import { openThread } from '../actions';
import { activeThreadId, codeData } from '../state';
import { failed, lacksPackages, messageOf, send, titleOfThread } from './home';
import { type Cursor, cursorOf, type Line, nextNeed } from './model';
import { openWith } from './open-with';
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
    await send(threadId, currentStrings(appMessageStrings).finishLeft);
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

// ------------------------------------------------------------- opening things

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
    shipped(threadId, folder, await runShip(folder, plan, { threadId }));
  } catch (error) {
    failed(words().couldNot(messageOf(error)), threadId);
  }
}

/** Says from the list what a run came to; what it did not do can be gone on with there. */
function shipped(threadId: string, folder: string, result: ShipResult | null): void {
  if (result === null) return;
  const s = shipWords();
  if (result.pullRequest !== null) setThreadSummary(threadId, result.pullRequest);
  const about = titleOfThread(threadId);
  const problem = failureOf(result, s);
  const install = problem?.fix === 'install' ? installOf(result.error?.data) : null;
  const again = folderState(folder).outcome?.again ?? null;
  if (install !== null && again !== null) {
    lacksPackages(threadId, folder, install, async (only) => {
      shipped(threadId, folder, (await again(only)) as ShipResult | null);
    });
    return;
  }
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
}

/**
 * Takes a pull request's next step from its line, as the card of its own tab does it. The line
 * knows only its summary, so it is read whole first, with the same rules: when that makes it
 * another step than the one pressed (a remark nobody answered, a check that began), nothing is
 * done and the card opens, which says it all.
 */
export async function movePull(
  threadId: string,
  pull: PullRequestSummary,
  pressed: NextStep['kind'],
): Promise<void> {
  const s = shipWords();
  const { repo, number } = pull;
  const key = `${threadId}#${number}`;
  try {
    const [detail, connection] = await Promise.all([
      host.call('hosting.pullRequest', { repo, number }),
      host.call('hosting.connection'),
    ]);
    const step = nextOf({
      detail,
      self: connection.state === 'connected' ? connection.account.login : null,
      busy: false,
      sent: sentOf(key),
      woken: null,
      plan: null,
      waiting: false,
      agent: true,
      now: Date.now(),
    });
    if (step.kind !== pressed || (step.kind === 'merge' && step.work !== null)) {
      setThreadSummary(threadId, detail);
      showPull(threadId);
      return;
    }
    switch (step.kind) {
      case 'fix':
        await send(threadId, await workMessage(detail, step.work, s));
        noteSent(key, detail.headSha, step.work);
        return;
      case 'ready':
        setThreadSummary(threadId, await host.call('hosting.markReady', { repo, number }));
        break;
      case 'update':
        await host.call('hosting.updateBranch', { repo, number, expectedHead: detail.headSha });
        toast({ text: s.branchUpdated, tone: 'ok' });
        break;
      case 'whenPassed':
        return await mergeWhenPassed(threadId, detail, s);
      case 'merge': {
        const method = await askMerge(detail, s, false);
        if (method === null) return;
        const merged = await host.call(
          'hosting.mergePullRequest',
          { repo, number, method, expectedHead: detail.headSha },
          { timeoutMs: 60_000 },
        );
        setThreadSummary(threadId, merged);
        toast({ text: s.didMerge(number), tone: 'ok' });
        break;
      }
      default:
        showPull(threadId);
        return;
    }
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
