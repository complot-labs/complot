/**
 * How the welcome's stepper draws its steps. A step behind the current one is
 * done only when what it is for is there (a tool that is ready, a project);
 * one passed without it was skipped, and is never drawn as done.
 */
export type StepMark = 'current' | 'done' | 'skipped' | 'ahead';

/** `met[i]`: what step `i` is for is there. */
export function stepMarks(current: number, met: readonly boolean[]): StepMark[] {
  return met.map((ok, index) => {
    if (index === current) return 'current';
    if (index > current) return 'ahead';
    return ok ? 'done' : 'skipped';
  });
}
