import { describe, expect, it } from 'vitest';
import { appMessageLine } from './app-message';
import { threadStrings } from './strings';

const line = (message: Parameters<typeof appMessageLine>[0], language: 'en' | 'es' = 'en') =>
  appMessageLine(message, threadStrings[language]);

describe('the line of a message the app wrote', () => {
  const pull = { kind: 'pull', number: '7', conflicts: null, checks: [], reviews: 0, comments: 0 };

  it('says which pull request it came from, and what it holds', () => {
    expect(
      line({ ...pull, kind: 'pull', checks: ['test', 'e2e checkout'], reviews: 1, comments: 2 }),
    ).toEqual({
      name: 'Sent from pull request #7',
      holds: 'test · e2e checkout · 1 review · 2 comments',
    });
    expect(line({ ...pull, kind: 'pull', conflicts: 'main' }, 'es')).toEqual({
      name: 'Enviado desde el pull request #7',
      holds: 'conflictos con main',
    });
  });

  it('counts the checks when there are too many to name', () => {
    expect(line({ ...pull, kind: 'pull', checks: ['a', 'b', 'c', 'd'] }).holds).toBe(
      '4 failed checks',
    );
  });

  it('says what was asked about the folder', () => {
    expect(line({ kind: 'resolve' }).name).toBe('Asked to resolve the conflicts');
    expect(line({ kind: 'finish', operation: 'rebase' }).name).toBe('Asked to finish the rebase');
    expect(line({ kind: 'finish', operation: null }).name).toBe('Asked to finish the merge');
    expect(line({ kind: 'mergeBase', base: 'main' }).name).toBe(
      'Asked to resolve the conflicts with main',
    );
    expect(line({ kind: 'sync', upstream: 'origin/retries' }).name).toBe(
      'Asked to bring in origin/retries',
    );
  });
});
