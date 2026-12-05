import { describe, expect, it } from 'vitest';
import type { ProviderLimits } from '../../../shared/sessions';
import { mostConstrained, reported, toneOf, warningWindow, windowName } from './model';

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

  it("names a window in the tool's words, or by its id", () => {
    const [first, second] = limits('a', [1, 2]).windows;
    expect(first && windowName(first)).toBe('5-hour');
    expect(second && windowName(second)).toBe('window 1');
  });

  it('warns the composer from the threshold on', () => {
    expect(warningWindow(limits('a', [50, 89]), 90)).toBeNull();
    expect(warningWindow(limits('a', [50, 92]), 90)?.usedPercent).toBe(92);
  });
});
