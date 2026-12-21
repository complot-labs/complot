import { describe, expect, it } from 'vitest';
import type { LimitWindow, ProviderLimits } from '../../shared/sessions';
import type { TurnOutcome } from '../sessions/engine/service';
import { saysSignedOut } from '../sessions/engine/turn-waits';
import { ToolWaits, TRY_AGAIN_MS } from './tool-waits';

const HOUR = 60 * 60_000;
const START = Date.parse('2026-12-07T10:00:00Z');
const agent = { providerId: 'claude', controls: { model: 'opus' } };
const other = { providerId: 'claude', controls: { model: 'sonnet' } };

const window = (id: string, usedPercent: number, resetsAt: number | null): LimitWindow => ({
  id,
  label: '',
  usedPercent,
  resetsAt,
});
const failed = (waitsFor?: TurnOutcome['waitsFor']): TurnOutcome => ({
  threadId: 't',
  turnId: 'x',
  status: 'failed',
  text: '',
  error: 'no',
  ...(waitsFor === undefined ? {} : { waitsFor }),
});
const completed: TurnOutcome = { ...failed(), status: 'completed', error: null };

function rig() {
  const state = {
    now: START,
    provider: 'ready' as 'ready' | 'signedOut',
    limits: null as ProviderLimits | null,
  };
  const limits = (stand: ProviderLimits['state'], windows: LimitWindow[]): ProviderLimits => ({
    providerId: 'claude',
    account: 'me',
    state: stand,
    windows,
    updatedAt: state.now,
    unavailable: null,
  });
  const waits = new ToolWaits({
    provider: () => ({ state: state.provider }),
    limits: () => state.limits,
    now: () => state.now,
  });
  return { state, limits, waits };
}

describe('what an agent’s tool makes its work wait for', () => {
  it('a full window, until the last reset of the full ones; a sign-out, with no time', () => {
    const { state, limits, waits } = rig();
    expect(waits.of(agent)).toBeNull();
    state.limits = limits('reached', [
      window('five_hour', 100, START + HOUR),
      window('seven_day', 100, START + 5 * HOUR),
    ]);
    expect(waits.of(agent)).toEqual({ for: 'limit', until: START + 5 * HOUR });
    // The figure was not read again since: its reset passed all the same.
    state.now = START + 5 * HOUR;
    expect(waits.of(agent)).toBeNull();
    state.provider = 'signedOut';
    expect(waits.of(agent)).toEqual({ for: 'signIn', until: null });
  });

  it('one model’s own window holds nobody ahead; a refusal says it, for that model alone', () => {
    const { state, limits, waits } = rig();
    state.limits = limits('reached', [window('seven_day_opus', 100, START + 50 * HOUR)]);
    expect(waits.of(agent)).toBeNull();
    const until = START + 50 * HOUR;
    expect(waits.after(agent, failed({ for: 'limit', until }))).toEqual({ for: 'limit', until });
    expect(waits.of(agent)).toEqual({ for: 'limit', until });
    expect(waits.of(other)).toBeNull();
    state.now = until;
    expect(waits.of(agent)).toBeNull();
  });

  it('with no known end it tries again after an hour, never held for good', () => {
    const { state, waits } = rig();
    const wait = { for: 'limit', until: null } as const;
    expect(waits.after(agent, failed(wait))).toEqual(wait);
    state.now += TRY_AGAIN_MS - 1;
    expect(waits.of(agent)).toEqual(wait);
    state.now += 1;
    expect(waits.of(agent)).toBeNull();
  });

  it('ends when a turn completes, the person signs in, or a later figure has room', () => {
    const { state, limits, waits } = rig();
    waits.after(agent, failed({ for: 'limit', until: START + HOUR }));
    waits.after(agent, completed);
    expect(waits.of(agent)).toBeNull();
    waits.after(agent, failed({ for: 'signIn', until: null }));
    waits.signedIn('claude');
    expect(waits.of(agent)).toBeNull();
    state.limits = limits('ok', []);
    waits.after(agent, failed({ for: 'limit', until: START + HOUR }));
    expect(waits.of(agent)).not.toBeNull();
    state.now += 60_000;
    state.limits = limits('ok', []);
    expect(waits.of(agent)).toBeNull();
  });

  it('a turn that only failed waits for nothing', () => {
    const { waits } = rig();
    expect(waits.after(agent, failed())).toBeNull();
    expect(waits.after(agent, { ...failed(), status: 'interrupted' })).toBeNull();
  });
});

describe('a turn’s error that says nobody is signed in', () => {
  it('is told from any other error', () => {
    for (const text of [
      'Invalid API key · Please run /login',
      'Not logged in · Please run /login',
      'OAuth token has expired. Please obtain a new token',
      'API Error: 401 {"type":"error","error":{"type":"authentication_error"}}',
      'unexpected status 401 Unauthorized',
      'Codex is not signed in',
      'Grok no tiene la sesión iniciada',
      'Authentication required',
    ]) {
      expect(saysSignedOut(text), text).toBe(true);
    }
    for (const text of [null, '', 'Network down', 'The turn failed', 'exit code 401']) {
      expect(saysSignedOut(text), String(text)).toBe(false);
    }
  });
});
