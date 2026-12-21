import { describe, expect, it } from 'vitest';
import type { ControlOption, SessionControl } from '../../../../shared/sessions';
import { endStop, levelsOf, lifeOf, nearestStop, restingLevel, stepStop, stopAt } from './effort';

const option = (id: string, unavailable: string | null = null): ControlOption => ({
  id,
  label: id,
  hint: null,
  risk: 'none',
  group: null,
  unavailable,
});

const five = ['low', 'medium', 'high', 'xhigh', 'max'].map((id) => option(id));

describe('stopAt', () => {
  it('spreads the levels evenly from end to end', () => {
    expect(stopAt(0, 5)).toBe(0);
    expect(stopAt(2, 5)).toBe(0.5);
    expect(stopAt(4, 5)).toBe(1);
  });

  it('fills the track for a single level', () => {
    expect(stopAt(0, 1)).toBe(1);
  });
});

describe('nearestStop', () => {
  it('lands on the closest level', () => {
    expect(nearestStop(five, 0)).toBe(0);
    expect(nearestStop(five, 0.6)).toBe(2);
    expect(nearestStop(five, 0.9)).toBe(4);
    expect(nearestStop(five, 1.4)).toBe(4);
  });

  it('never lands on a level that cannot be picked', () => {
    const options = [option('low'), option('medium', 'Not on this model'), option('high')];
    expect(nearestStop(options, 0.5)).not.toBe(1);
    expect(nearestStop([option('only', 'No')], 0.5)).toBe(-1);
  });
});

describe('stepStop and endStop', () => {
  it('walks by one and stays at the ends', () => {
    expect(stepStop(five, 2, 1)).toBe(3);
    expect(stepStop(five, 4, 1)).toBe(4);
    expect(stepStop(five, 0, -1)).toBe(0);
  });

  it('skips a level that cannot be picked', () => {
    const options = [option('low'), option('medium', 'No'), option('high')];
    expect(stepStop(options, 0, 1)).toBe(2);
    expect(stepStop(options, 2, -1)).toBe(0);
  });

  it('finds the first and last levels', () => {
    expect(endStop(five, 1)).toBe(0);
    expect(endStop(five, -1)).toBe(4);
    expect(endStop([option('x', 'No')], 1)).toBe(-1);
  });
});

describe('lifeOf', () => {
  it('moves only at the two highest levels, the highest the strongest', () => {
    expect([0, 1, 2, 3, 4].map((index) => lifeOf(index, 5))).toEqual([0, 0, 0, 1, 2]);
  });

  it('gives two levels only a highest', () => {
    expect([0, 1].map((index) => lifeOf(index, 2))).toEqual([0, 2]);
  });

  it('keeps a single level, or none chosen, calm', () => {
    expect(lifeOf(0, 1)).toBe(0);
    expect(lifeOf(-1, 5)).toBe(0);
  });
});

describe('a mode beside the levels', () => {
  const mode: ControlOption = { ...option('persistent'), label: 'Persistent', mode: true };
  const control = (value: string, defaultValue = 'low'): SessionControl => ({
    id: 'effort',
    role: 'effort',
    label: 'Reasoning effort',
    options: [...five, mode],
    value,
    defaultValue,
    applies: 'nextTurn',
  });

  it('is not a stop on the track', () => {
    expect(levelsOf(control('high')).map((level) => level.id)).toEqual(five.map((o) => o.id));
  });

  it('rests the knob on the level in force, whatever was set before', () => {
    expect(restingLevel(control('high'), 'max')).toBe('high');
  });

  it('while the mode is on, rests it on the level last set with the model, else the control’s own', () => {
    expect(restingLevel(control('persistent'), 'max')).toBe('max');
    expect(restingLevel(control('persistent', 'medium'), undefined)).toBe('medium');
    // A level the model no longer has, and a mode kept as a level by an older build.
    expect(restingLevel(control('persistent', 'medium'), 'ultra')).toBe('medium');
    expect(restingLevel(control('persistent', 'medium'), 'persistent')).toBe('medium');
  });
});
