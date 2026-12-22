import { describe, expect, it } from 'vitest';
import { type ScopesInput, scopesOf } from './scopes';

const facts = (aheadOfBase: number, overrides: object = {}): NonNullable<ScopesInput['facts']> => ({
  branch: 'retries',
  head: 'a'.repeat(40),
  onDefault: false,
  baseRef: 'main',
  aheadOfBase,
  ...overrides,
});
const NOTHING: ScopesInput = {
  facts: null,
  failed: false,
  made: false,
  read: false,
  hasTurn: false,
  picked: null,
};

describe('the scope the changes open on', () => {
  it('waits for the plan where the branch may have commits, however soon its status comes', () => {
    expect(scopesOf(NOTHING).ready).toBe(false);
    expect(scopesOf({ ...NOTHING, read: true, hasTurn: true }).ready).toBe(false);
    // So the first scope drawn is the branch's, without passing through another one.
    expect(scopesOf({ ...NOTHING, facts: facts(2) })).toMatchObject({
      ready: true,
      readable: true,
      scopeId: 'branch',
    });
  });

  it('is known without git for a folder the app has just made, and the plan only adds to it', () => {
    const born = { ...NOTHING, made: true };
    expect(scopesOf(born)).toMatchObject({
      ready: true,
      readable: false,
      scopeId: 'uncommitted',
      available: ['uncommitted'],
    });
    expect(scopesOf({ ...born, read: true })).toMatchObject({
      readable: true,
      scopeId: 'uncommitted',
    });
    expect(scopesOf({ ...born, read: true, facts: facts(0) })).toMatchObject({
      scopeId: 'uncommitted',
      available: ['uncommitted', 'commits'],
      hasBranch: true,
    });
  });

  it('keeps what was picked while it exists', () => {
    const picked = { ...NOTHING, facts: facts(1), hasTurn: true, picked: 'turn' } as const;
    expect(scopesOf(picked).scopeId).toBe('turn');
    expect(scopesOf({ ...picked, hasTurn: false }).scopeId).toBe('branch');
    // On the default branch there is nothing to compare with.
    expect(scopesOf({ ...picked, facts: facts(3, { onDefault: true }) }).available).toEqual([
      'turn',
      'uncommitted',
      'commits',
    ]);
  });
});
