/**
 * The one door to the dot-matrix pieces: the sign that a thread is working is
 * the app's own indicator.
 */
import {
  WorkingIndicator as Indicator,
  type IndicatorSize,
} from '../motif/indicator/WorkingIndicator';

export interface WorkingIndicatorProps {
  /** 14 in a work row, 12 in dense places. */
  readonly size?: IndicatorSize;
  readonly className?: string;
}

/** The sign that a thread is working. One per thread. */
export function WorkingIndicator({ size = 14, className }: WorkingIndicatorProps) {
  return <Indicator size={size} {...(className === undefined ? {} : { className })} />;
}
