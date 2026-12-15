import { describe, expect, it } from 'vitest';
import type { Item, Notice, ProviderLimits } from '../../../shared/sessions';
import {
  awaiting,
  limitName,
  mostConstrained,
  reported,
  resetSaid,
  resetToWrite,
  staleness,
  toneOf,
  warningWindow,
  windowName,
} from './model';
import { usageStrings } from './strings';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

let seq = 0;
const user = (turnId: string): Item => ({
  id: `u${++seq}`,
  seq,
  turnId,
  at: NOW,
  kind: 'user',
  text: 'You have reached the limit now',
  attachments: [],
});
const text = (turnId: string): Item => ({
  id: `t${++seq}`,
  seq,
  turnId,
  at: NOW,
  kind: 'text',
  text: 'Noted.',
  streaming: false,
});
const notice = (turnId: string, patch: Partial<Notice> = {}): Item => ({
  id: `n${++seq}`,
  seq,
  turnId,
  at: NOW,
  kind: 'notice',
  notice: {
    level: 'warn',
    code: 'limitReached',
    text: 'You have reached the 5-hour limit.',
    resetsAt: NOW + HOUR,
    ...patch,
  },
});

const limits = (
  providerId: string,
  used: readonly number[],
  unavailable: string | null = null,
): ProviderLimits => ({
  providerId,
  account: null,
  state: 'ok',
  windows: used.map((usedPercent, index) => ({
    id: `window_${index}`,
    label: index === 0 ? '5-hour' : '',
    usedPercent,
    resetsAt: null,
  })),
  updatedAt: null,
  unavailable,
});

describe('plan usage', () => {
  it('has nothing to show for a tool that reports nothing', () => {
    expect(reported(undefined)).toBe(false);
    expect(reported(limits('a', []))).toBe(false);
    expect(reported(limits('a', [10], 'This tool reports no usage'))).toBe(false);
    expect(mostConstrained([limits('a', [])])).toBeNull();
  });

  it('speaks for the fullest window of every tool', () => {
    const top = mostConstrained([limits('a', [20, 70]), limits('b', [65])]);
    expect(top?.providerId).toBe('a');
    expect(top?.window.usedPercent).toBe(70);
  });

  it('is neutral below the warning share', () => {
    expect(toneOf(89, 90)).toBe('neutral');
    expect(toneOf(90, 90)).toBe('warn');
    expect(toneOf(100, 90)).toBe('bad');
  });

  it('names a window in words, never by its id', () => {
    const [first, second] = limits('a', [1, 2]).windows;
    expect(first && windowName(first, usageStrings.en)).toBe('5-hour');
    expect(second && windowName(second, usageStrings.en)).toBe('Window 1');
    const named = (id: string, label = '') => ({ id, label, usedPercent: 0, resetsAt: null });
    expect(windowName(named('five_hour'), usageStrings.en)).toBe('5-hour');
    expect(windowName(named('seven_day'), usageStrings.en)).toBe('Weekly');
    expect(windowName(named('seven_day_deep'), usageStrings.en)).toBe('Weekly · Deep');
    expect(windowName(named('primary', '5h'), usageStrings.en)).toBe('5-hour');
    expect(windowName(named('five_hour'), usageStrings.es)).toBe('5 horas');
    expect(windowName(named('seven_day_deep'), usageStrings.es)).toBe('Semanal · Deep');
  });

  it('names a limit inside a sentence, in each language', () => {
    const named = (id: string) => ({ id, label: '', usedPercent: 0, resetsAt: null });
    expect(limitName(named('five_hour'), usageStrings.en)).toBe('5-hour limit');
    expect(limitName(named('seven_day_deep'), usageStrings.en)).toBe('Weekly limit for Deep');
    expect(limitName(named('five_hour'), usageStrings.es)).toBe('Límite de 5 horas');
    expect(limitName(named('seven_day'), usageStrings.es)).toBe('Límite semanal');
    expect(limitName(named('seven_day_deep'), usageStrings.es)).toBe('Límite semanal de Deep');
    expect(usageStrings.en.warning(limitName(named('five_hour'), usageStrings.en), '93 %')).toBe(
      '5-hour limit: 93 % used',
    );
  });

  it('says what a credit window counts, as the tool does', () => {
    // Codex 0.172.0 calls its month-long window "Monthly credit limit"; its driver labels it so.
    const credits = { id: 'primary', label: 'Monthly credits', usedPercent: 0, resetsAt: null };
    expect(windowName(credits, usageStrings.en)).toBe('Monthly credits');
    expect(limitName(credits, usageStrings.en)).toBe('Monthly credit limit');
    expect(windowName(credits, usageStrings.es)).toBe('Créditos mensuales');
    expect(limitName(credits, usageStrings.es)).toBe('Límite mensual de créditos');
    const weekly = { id: 'x', label: 'Weekly credits', usedPercent: 0, resetsAt: null };
    expect(windowName(weekly, usageStrings.es)).toBe('Créditos semanales');
    const daily = { id: 'x', label: 'Daily credits', usedPercent: 0, resetsAt: null };
    expect(windowName(daily, usageStrings.es)).toBe('Créditos diarios');
    // A window that counts nothing in particular stays as it was.
    expect(windowName({ ...credits, label: 'Monthly' }, usageStrings.en)).toBe('Monthly');
  });

  it('warns the composer from the threshold on', () => {
    expect(warningWindow(limits('a', [50, 89]), 90)).toBeNull();
    expect(warningWindow(limits('a', [50, 92]), 90)?.usedPercent).toBe(92);
  });

  it('reads the reset a notice of the last turn writes, and no other', () => {
    expect(resetSaid([])).toBeNull();
    // The limit's notice and the tool's last words after it: the turn still ends on the notice.
    expect(resetSaid([user('a'), notice('a'), text('a')])).toBe(NOW + HOUR);
    // The latest of two notices speaks.
    expect(
      resetSaid([user('a'), notice('a'), notice('a', { resetsAt: NOW + 2 * HOUR }), text('a')]),
    ).toBe(NOW + 2 * HOUR);
    // A notice that writes no reset says no hour.
    expect(resetSaid([user('a'), notice('a', { resetsAt: null }), text('a')])).toBeNull();
    // Once the person writes again, the notice is an older turn's: the chip says the hour again.
    expect(resetSaid([user('a'), notice('a'), text('a'), user('b'), text('b')])).toBeNull();
  });

  it('writes the reset once: not again beside a notice that says the same moment', () => {
    const window = { id: 'five_hour', label: '5-hour', usedPercent: 100, resetsAt: NOW + HOUR };
    expect(resetToWrite(window, null, NOW)).toBe(NOW + HOUR);
    expect(resetToWrite(window, NOW + HOUR, NOW)).toBeNull();
    // The same minute as the notice draws it.
    expect(resetToWrite(window, NOW + HOUR + 20_000, NOW)).toBeNull();
    // Another moment is news: the weekly window is the fuller one now, say, and resets later.
    expect(resetToWrite(window, NOW + 3 * HOUR, NOW)).toBe(NOW + HOUR);
    // A reset that is past is not written at all.
    expect(resetToWrite({ ...window, resetsAt: NOW - 1 }, null, NOW)).toBeNull();
    expect(resetToWrite({ ...window, resetsAt: null }, null, NOW)).toBeNull();
  });
});

describe('the age of a figure', () => {
  const entry = (patch: Partial<ProviderLimits> = {}): ProviderLimits => ({
    providerId: 'claude',
    account: null,
    state: 'ok',
    windows: [{ id: 'seven_day', label: '', usedPercent: 37, resetsAt: NOW + 70 * HOUR }],
    updatedAt: NOW,
    unavailable: null,
    checkedAt: NOW,
    error: null,
    ...patch,
  });

  it('is not said while the figure is fresh', () => {
    expect(staleness(entry(), NOW + 4 * 60_000)).toBeNull();
  });

  it('is said once the figure is old enough to doubt', () => {
    expect(staleness(entry(), NOW + 2 * HOUR)).toEqual({ ageMs: 2 * HOUR, error: null });
  });

  it('is said at once when the tool could not be read again, with why', () => {
    const failed = entry({ checkedAt: NOW + 60_000, error: 'The check did not answer in time' });
    expect(staleness(failed, NOW + 60_000)).toEqual({
      ageMs: 60_000,
      error: 'The check did not answer in time',
    });
  });

  it('has nothing to say for a tool with no figure', () => {
    expect(staleness(entry({ windows: [], updatedAt: null }), NOW + 2 * HOUR)).toBeNull();
  });
});

describe('a tool waiting for its figure', () => {
  const base: ProviderLimits = {
    providerId: 'grok',
    account: null,
    state: 'unknown',
    windows: [],
    updatedAt: null,
    unavailable: null,
  };

  it('is being read when it reports usage and has none now', () => {
    expect(awaiting(base)).toEqual({ failed: null });
    expect(awaiting({ ...base, error: 'No answer' })).toEqual({ failed: 'No answer' });
  });

  it('is not waiting when it reports nothing (its reason is shown) or has its windows', () => {
    expect(awaiting({ ...base, unavailable: 'Reports nothing' })).toBeNull();
    expect(
      awaiting({
        ...base,
        windows: [{ id: 'weekly', label: 'weekly credits', usedPercent: 37, resetsAt: null }],
      }),
    ).toBeNull();
    expect(awaiting(undefined)).toBeNull();
  });

  it('names Grok’s window as its usage screen does, its period’s limit', () => {
    // Grok 1.0.112 names the row "Weekly limit": a row says the period, a sentence the limit.
    const window = { id: 'weekly', label: 'Weekly limit', usedPercent: 37, resetsAt: null };
    expect(windowName(window, usageStrings.en)).toBe('Weekly');
    expect(windowName(window, usageStrings.es)).toBe('Semanal');
    expect(limitName(window, usageStrings.en)).toBe('Weekly limit');
    expect(limitName(window, usageStrings.es)).toBe('Límite semanal');
  });

  it('names a window a tool counts in credits as it counts them', () => {
    const window = { id: 'weekly', label: 'weekly credits', usedPercent: 37, resetsAt: null };
    expect(windowName(window, usageStrings.en)).toBe('Weekly credits');
    expect(windowName(window, usageStrings.es)).toBe('Créditos semanales');
    expect(limitName(window, usageStrings.en)).toBe('Weekly credit limit');
  });

  it('names a window Claude keeps for one model by that model', () => {
    const window = { id: 'seven_day_fable', label: 'Weekly Fable', usedPercent: 5, resetsAt: null };
    expect(windowName(window, usageStrings.en)).toBe('Weekly · Fable');
    expect(windowName(window, usageStrings.es)).toBe('Semanal · Fable');
    expect(limitName(window, usageStrings.en)).toBe('Weekly limit for Fable');
  });
});
