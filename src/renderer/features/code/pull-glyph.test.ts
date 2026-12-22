import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import { CHECKS_START_MS, type PullRequestSummary } from '../../../shared/hosting';
import { pullOnLine, pullRequestGlyph } from './derive';

const pull = (change: Partial<PullRequestSummary> = {}): PullRequestSummary =>
  ({
    state: 'open',
    draft: false,
    mergeable: null,
    mergeableState: null,
    reviewDecision: null,
    updatedAt: 0,
    checks: { state: 'none', total: 0, passed: 0, failed: 0, pending: 0 },
    ...change,
  }) as PullRequestSummary;
const checks = (state: PullRequestSummary['checks']['state']): PullRequestSummary['checks'] => ({
  state,
  total: 1,
  passed: 0,
  failed: 0,
  pending: 0,
});

describe('how a pull request stands in the sidebar', () => {
  it('says what is left to do before what merely is', () => {
    expect(pullRequestGlyph(pull())).toBe('open');
    expect(pullRequestGlyph(pull({ draft: true }))).toBe('draft');
    expect(pullRequestGlyph(pull({ draft: true, checks: checks('failed') }))).toBe('failed');
    expect(pullRequestGlyph(pull({ reviewDecision: 'changesRequested' }))).toBe('changes');
    expect(pullRequestGlyph(pull({ mergeable: false, checks: checks('failed') }))).toBe(
      'conflicts',
    );
  });

  it('is ready only when the service says it can be merged', () => {
    expect(pullRequestGlyph(pull({ mergeable: true, mergeableState: 'clean' }))).toBe('ready');
    expect(pullRequestGlyph(pull({ mergeable: true, mergeableState: 'blocked' }))).toBe('open');
    expect(pullRequestGlyph(pull({ mergeable: null, mergeableState: 'clean' }))).toBe('open');
  });

  it('is not ready while a check runs, nor before the checks had time to start', () => {
    const clean = { mergeable: true, mergeableState: 'clean' } as const;
    expect(pullRequestGlyph(pull({ ...clean, checks: checks('passed') }))).toBe('ready');
    expect(pullRequestGlyph(pull({ ...clean, checks: checks('pending') }))).toBe('open');
    const pushed = pull({ ...clean, updatedAt: 1_000_000 });
    expect(pullRequestGlyph(pushed, 1_005_000)).toBe('open');
    expect(pullRequestGlyph(pushed, 1_000_000 + CHECKS_START_MS)).toBe('ready');
    expect(pullRequestGlyph({ ...pushed, checks: checks('passed') }, 1_005_000)).toBe('ready');
  });

  it('is over once merged or closed, whatever the checks said', () => {
    expect(pullRequestGlyph(pull({ state: 'merged', checks: checks('failed') }))).toBe('merged');
    expect(pullRequestGlyph(pull({ state: 'closed', mergeable: false }))).toBe('closed');
  });
});

describe('how it stands on the line of its thread', () => {
  it('is not ready while the thread holds changes it lacks', () => {
    const holds = (files: number) =>
      ({ changes: files === 0 ? null : { files, added: 1, removed: 0 } }) as ThreadWorkspace;
    expect(pullOnLine('ready', holds(0))).toBe('ready');
    expect(pullOnLine('ready', holds(2))).toBe('open');
    expect(pullOnLine('failed', holds(2))).toBe('failed');
    expect(pullOnLine(undefined, holds(2))).toBeUndefined();
  });
});
