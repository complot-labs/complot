import { describe, expect, it } from 'vitest';
import type { DiffFile } from '../../../../shared/git';
import { sidesOf } from './picture';

const file = (status: DiffFile['status'], oldPath: string | null = null): DiffFile => ({
  path: 'art/cover.png',
  oldPath,
  status,
  added: null,
  removed: null,
  binary: true,
});

describe('the sides of a changed picture', () => {
  it('are both only when it was changed', () => {
    const now = { ref: null, path: 'art/cover.png' };
    const was = { ref: 'base', path: 'art/cover.png' };
    expect(sidesOf(file('modified'), 'base', null)).toEqual([was, now]);
    expect(sidesOf(file('added'), 'base', null)).toEqual([now]);
    expect(sidesOf(file('deleted'), 'base', null)).toEqual([was]);
    // Moved, it is the same picture twice.
    expect(sidesOf(file('renamed', 'cover.png'), 'base', null)).toEqual([now]);
    // Nothing to compare with yet: what is there now.
    expect(sidesOf(file('modified'), null, null)).toEqual([now]);
  });
});
