import { describe, expect, it } from 'vitest';
import type { PullRequestSummary } from '../../../shared/hosting';
import { pullRequestGlyph } from './derive';

const pull = (change: Partial<PullRequestSummary> = {}): PullRequestSummary =>
  ({
    state: 'open',
    draft: false,
    mergeable: null,
    mergeableState: null,
    reviewDecision: null,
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

  it('is over once merged or closed, whatever the checks said', () => {
    expect(pullRequestGlyph(pull({ state: 'merged', checks: checks('failed') }))).toBe('merged');
    expect(pullRequestGlyph(pull({ state: 'closed', mergeable: false }))).toBe('closed');
  });
});
