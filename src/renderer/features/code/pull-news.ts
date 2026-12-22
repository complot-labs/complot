/**
 * How a thread's pull request is drawn wherever the thread is a line: its glyph, the tone of how
 * it stands, and the one word for it when there is something to do or the work is over.
 */
import type { ThreadWorkspace } from '../../../shared/code';
import type { IconName } from '../../ui/Icon';
import type { PullRequestGlyph } from './state';

export type PullTone = 'ok' | 'warn' | 'bad';
export type PullWord = 'pullConflicts' | 'pullFailed' | 'pullChanges' | 'pullReady' | 'pullMerged';

export const PULL_NEWS = {
  conflicts: { icon: 'git-pull-request', tone: 'bad', word: 'pullConflicts' },
  failed: { icon: 'git-pull-request', tone: 'bad', word: 'pullFailed' },
  changes: { icon: 'git-pull-request', tone: 'warn', word: 'pullChanges' },
  ready: { icon: 'git-pull-request', tone: 'ok', word: 'pullReady' },
  open: { icon: 'git-pull-request' },
  draft: { icon: 'git-pull-request-draft' },
  merged: { icon: 'git-merge', word: 'pullMerged' },
  closed: { icon: 'git-pull-request-closed' },
} as const satisfies Record<
  PullRequestGlyph,
  { readonly icon: IconName; readonly tone?: PullTone; readonly word?: PullWord }
>;

export interface PullLook {
  readonly icon: IconName;
  readonly tone?: PullTone;
  readonly word?: PullWord;
}

export const pullLook = (pull: PullRequestGlyph): PullLook => PULL_NEWS[pull];

/** The same on its thread's line: it is not ready while the thread holds changes it lacks. */
export function pullOnLine(
  pullRequest: PullRequestGlyph | undefined,
  workspace: ThreadWorkspace | undefined,
): PullRequestGlyph | undefined {
  return pullRequest === 'ready' && (workspace?.changes?.files ?? 0) > 0 ? 'open' : pullRequest;
}
