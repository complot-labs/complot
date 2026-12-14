import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../../shared/sessions';
import { notReadyWords } from './blocked';
import { composerStrings } from './strings';

const tool = (patch: Partial<ProviderStatus>): ProviderStatus => ({
  id: 'grok',
  name: 'Grok',
  state: 'ready',
  reason: null,
  version: null,
  path: null,
  account: null,
  capabilities: [],
  missing: {},
  ...patch,
});

describe('a tool that cannot be used', () => {
  const s = composerStrings.en;

  it('says its own reason when it has one, and the action that mends its state', () => {
    expect(notReadyWords(tool({ state: 'signedOut', reason: 'Grok is signed out' }), s)).toEqual({
      reason: 'Grok is signed out',
      action: 'Sign in',
    });
  });

  it('says its state in the app’s words when it gives no reason', () => {
    expect(notReadyWords(tool({ state: 'notInstalled' }), s)).toEqual({
      reason: 'Grok is not installed',
      action: 'Set up',
    });
    expect(notReadyWords(tool({ state: 'unsupported' }), s)).toEqual({
      reason: 'This version of Grok is not supported',
      action: 'Open settings',
    });
    expect(notReadyWords(tool({ state: 'error' }), s)).toEqual({
      reason: 'Grok could not start',
      action: 'Open settings',
    });
  });

  it('with no tool at all, says so', () => {
    expect(notReadyWords(null, s)).toEqual({
      reason: 'No coding tool is set up',
      action: 'Set up',
    });
  });

  it('speaks the language it is given', () => {
    expect(notReadyWords(tool({ state: 'signedOut' }), composerStrings.es)).toEqual({
      reason: 'Grok no tiene la sesión iniciada',
      action: 'Iniciar sesión',
    });
  });
});
