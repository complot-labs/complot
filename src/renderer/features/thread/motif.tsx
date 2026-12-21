/**
 * The one door to the dot-matrix pieces: the sign that a thread is working is
 * the app's own, and so is the light over a word.
 */
import type { IndicatorPattern } from '../motif/indicator/patterns';
import {
  WorkingIndicator as Indicator,
  type IndicatorSize,
} from '../motif/indicator/WorkingIndicator';

export { Shimmer } from '../motif/indicator/Shimmer';

export interface WorkingIndicatorProps {
  /** 16 in a work row, 14 in a line of small type, 12 in dense places. */
  readonly size?: IndicatorSize;
  /** What the light does: `work` unless said (`phase.ts`). */
  readonly pattern?: IndicatorPattern;
  readonly className?: string;
}

/** The sign that a thread is working. One per thread. */
export function WorkingIndicator({
  size = 16,
  pattern = 'work',
  className,
}: WorkingIndicatorProps) {
  return (
    <Indicator size={size} pattern={pattern} {...(className === undefined ? {} : { className })} />
  );
}
