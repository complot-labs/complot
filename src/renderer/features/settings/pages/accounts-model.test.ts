import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../../../shared/sessions';
import { toolNote } from './accounts-model';
import { accountsPageStrings } from './strings';

const tool = (patch: Partial<ProviderStatus>): ProviderStatus => ({
  id: 'demo',
  name: 'Demo',
  state: 'ready',
  reason: null,
  version: '1.0.0',
  path: null,
  account: null,
  capabilities: [],
  missing: {},
  ...patch,
});

describe('a tool card’s line', () => {
  it('says in words that the check failed, keeps the tool’s detail for the tooltip and offers Check again', () => {
    const note = toolNote(tool({ state: 'error', reason: 'Demo did not answer: exit code 2' }));
    expect(note).toEqual({ kind: 'failed', detail: 'Demo did not answer: exit code 2' });
    for (const s of [accountsPageStrings.en, accountsPageStrings.es]) {
      expect(s.checkFailed('Demo')).toContain('Demo');
      expect(s.checkFailed('Demo')).not.toMatch(/exit code/i);
    }
    expect(accountsPageStrings.en.refresh).toBe('Check again');
    expect(accountsPageStrings.es.refresh).toBe('Volver a verificar');
  });

  it('a failed check with no detail still says so', () => {
    expect(toolNote(tool({ state: 'error', reason: null }))).toEqual({
      kind: 'failed',
      detail: null,
    });
  });

  it('a tool that says what to do keeps its own words', () => {
    const reason = 'Sign in from a terminal with the tool’s own login command';
    expect(toolNote(tool({ state: 'signedOut', reason }))).toEqual({
      kind: 'reason',
      text: reason,
    });
    expect(toolNote(tool({ state: 'unsupported', reason: null }))).toBeNull();
  });

  it('a ready tool has no line', () => {
    expect(toolNote(tool({}))).toBeNull();
  });
});
