/**
 * The one door to the dot-matrix pieces. They are being finished in another
 * lane (`features/motif`); until they are on main the working indicator is the
 * kit's stepped spinner. Swapping it is this file and nothing else.
 */
import { Spinner } from '../../ui/Spinner';

export interface WorkingIndicatorProps {
  /** 14 in a work row, 12 in dense places. */
  readonly size?: number;
  readonly className?: string;
}

/** The sign that a thread is working. One per thread. */
export function WorkingIndicator({ size = 14, className }: WorkingIndicatorProps) {
  return <Spinner size={size} {...(className === undefined ? {} : { className })} />;
}
