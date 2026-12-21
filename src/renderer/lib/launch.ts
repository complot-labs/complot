/**
 * The page's own milestones on the way to its first picture, in milliseconds since it was
 * opened. They travel with the news that the window may show and end in the log's one line about
 * the launch (`src/main/launch.ts`).
 */
export type PageStep =
  /** Its code runs: every module of the first picture is here. */
  | 'script'
  /** Theme and faces are in place. */
  | 'theme'
  /** The first drawing is in the document. */
  | 'drawn'
  /** The host answers. */
  | 'host'
  /** The section's lists are here. */
  | 'lists'
  /** Everything the first picture waited for is drawn. */
  | 'whole';

const marks: Partial<Record<PageStep, number>> = {};

/** Notes a milestone, the first time only. */
export function markLaunch(step: PageStep): void {
  marks[step] ??= Math.round(performance.now());
}

export function launchMarks(): Readonly<Record<string, number>> {
  return marks as Readonly<Record<string, number>>;
}
