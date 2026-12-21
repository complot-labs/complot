import { describe, expect, it } from 'vitest';
import { onAccent } from '../styles/appearance-model';
import { parseColor, ratio } from '../styles/token-contrast';
import { pointerColor } from './Pointer';

/** A Code thread's agent has no colour of its own: its pointer takes the accent and its ink. */
describe('the pointer’s colour', () => {
  it('takes the accent and the accent’s own ink for a Code thread', () => {
    expect(pointerColor('accent')).toEqual({
      '--ly-color': 'var(--accent)',
      '--ly-ink': 'var(--on-accent)',
    });
    expect(pointerColor('blue')).toEqual({ '--ly-color': 'var(--agent-blue)' });
    // The owner's warm accent and the presets: the name reads on its fill.
    for (const accent of ['#e07a3f', '#4c8dff', '#f2a52b', '#3fcf8e', '#8f7cf7']) {
      expect(
        ratio(parseColor(onAccent(accent)), parseColor(accent)),
        accent,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
