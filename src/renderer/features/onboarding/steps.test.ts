import { describe, expect, it } from 'vitest';
import { stepMarks } from './steps';

describe('the welcome stepper', () => {
  it('ticks a passed step only when what it is for is there', () => {
    // A tool is ready and a project was added: both steps behind are done.
    expect(stepMarks(2, [true, true, true])).toEqual(['done', 'done', 'current']);
  });

  it('never draws a skipped step as done', () => {
    // Continue without a project: the project step was skipped, not done.
    expect(stepMarks(2, [true, false, true])).toEqual(['done', 'skipped', 'current']);
    // No tool ready either.
    expect(stepMarks(2, [false, false, true])).toEqual(['skipped', 'skipped', 'current']);
  });

  it('marks nothing ahead, whatever is already there', () => {
    expect(stepMarks(0, [true, true, true])).toEqual(['current', 'ahead', 'ahead']);
    // Back on the first step after the last one: the steps ahead carry no mark.
    expect(stepMarks(0, [false, false, true])).toEqual(['current', 'ahead', 'ahead']);
  });
});
