import { describe, expect, it } from 'vitest';
import type { ProviderLimits } from '../../../shared/sessions';
import { limitName, mostConstrained, reported, toneOf, warningWindow, windowName } from './model';
import { usageStrings } from './strings';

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
});
