import { describe, expect, it } from 'vitest';
import { decide, type GateInput, sendsByKey } from './policy';
import { credentialRefused } from './toolset';

const field = (over: Partial<Parameters<typeof credentialRefused>[0]>) => ({
  secret: false,
  autocomplete: '',
  ...over,
});

describe('the person signs in themselves', () => {
  it('refuses to type into a password or a code field while an agent drives', () => {
    for (const profile of ['agent:a1', 'person'] as const) {
      expect(credentialRefused(field({ secret: true }), profile, 'https://mail.example')).toBe(
        true,
      );
      expect(
        credentialRefused(
          field({ autocomplete: 'current-password' }),
          profile,
          'https://accounts.example',
        ),
      ).toBe(true);
      expect(
        credentialRefused(field({ autocomplete: 'one-time-code' }), profile, 'https://x.example'),
      ).toBe(true);
    }
    // Any other field is typed as before.
    expect(credentialRefused(field({}), 'agent:a1', 'https://mail.example')).toBe(false);
    expect(
      credentialRefused(field({ autocomplete: 'email' }), 'agent:a1', 'https://mail.example'),
    ).toBe(false);
    // An agent's own browser never types one, not even on the person's own local server.
    expect(credentialRefused(field({ secret: true }), 'agent:a1', 'http://127.0.0.1:5173')).toBe(
      true,
    );
    // A coding thread in the person's browser may fill the test form of their local server.
    expect(credentialRefused(field({ secret: true }), 'person', 'http://localhost:5173')).toBe(
      false,
    );
  });
});

describe('acting as the person on a signed-in site', () => {
  const base: GateInput = {
    mode: 'free',
    kind: 'act',
    origin: 'https://mail.example',
    rule: null,
    approved: new Set(),
    consequence: 'send',
    signedIn: true,
  };

  it('asks before sending, deleting, buying or changing the account, in every mode', () => {
    for (const mode of ['ask', 'guided', 'free'] as const) {
      for (const consequence of ['send', 'delete', 'purchase', 'account'] as const) {
        expect(decide({ ...base, mode, consequence })).toBe('ask');
        // A site the person always allows still asks: the agent acts as them there.
        expect(decide({ ...base, mode, consequence, rule: 'allow' })).toBe('ask');
      }
    }
    // A blocked site stays blocked.
    expect(decide({ ...base, rule: 'deny' })).toBe('deny');
    // Off a signed-in site, the modes decide as before.
    expect(decide({ ...base, signedIn: false })).toBe('allow');
    expect(decide({ ...base, mode: 'guided', signedIn: false })).toBe('ask');
    // Reading and ordinary clicks stay free.
    expect(decide({ ...base, consequence: null })).toBe('allow');
    expect(decide({ ...base, consequence: 'submit' })).toBe('allow');
  });

  it('counts the keys that send what is being written', () => {
    expect(sendsByKey('Control+Enter')).toBe(true);
    expect(sendsByKey('ctrl+enter')).toBe(true);
    expect(sendsByKey('Meta+Return')).toBe(true);
    expect(sendsByKey('Shift+Control+Enter')).toBe(true);
    expect(sendsByKey('Enter')).toBe(false);
    expect(sendsByKey('Shift+Enter')).toBe(false);
    expect(sendsByKey('Control+A')).toBe(false);
  });
});

describe('an agent whose level asks nothing', () => {
  const base: GateInput = {
    mode: 'free',
    kind: 'act',
    origin: 'https://mail.example',
    rule: null,
    approved: new Set(),
    consequence: 'send',
    signedIn: true,
    asksNothing: true,
  };

  it('acts as the person on a signed-in site without asking', () => {
    for (const consequence of ['send', 'delete', 'purchase', 'account'] as const) {
      expect(decide({ ...base, consequence })).toBe('allow');
    }
    expect(decide({ ...base, kind: 'navigate', consequence: null })).toBe('allow');
    expect(decide({ ...base, kind: 'upload', consequence: null })).toBe('allow');
  });

  it('still never opens a site the person blocked: a refusal, not an ask', () => {
    expect(decide({ ...base, rule: 'deny' })).toBe('deny');
  });

  it('counts only with the top mode: a careful level keeps asking as it did', () => {
    for (const mode of ['ask', 'guided'] as const) {
      expect(decide({ ...base, mode })).toBe('ask');
    }
    // Opening a new site: the careful level asks; at the ordinary level it is looking.
    expect(
      decide({ ...base, mode: 'ask', signedIn: false, kind: 'navigate', consequence: null }),
    ).toBe('ask');
    expect(
      decide({ ...base, mode: 'guided', signedIn: false, kind: 'navigate', consequence: null }),
    ).toBe('allow');
    // A coding thread's own free mode, in the person's browser, still asks before acting as them.
    expect(decide({ ...base, asksNothing: undefined })).toBe('ask');
  });
});
