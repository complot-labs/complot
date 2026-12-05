import type { ReactNode } from 'react';
import { cx } from './cx';

export interface GroupLabelProps {
  readonly children: ReactNode;
  /** A count or a small action at the end. */
  readonly trailing?: ReactNode;
  readonly id?: string;
  readonly className?: string;
}

/** Meta type in the quiet gray. Sentence case, never uppercase. */
export function GroupLabel({ children, trailing, id, className }: GroupLabelProps) {
  return (
    <div className={cx('ui-group-label', className)}>
      <span id={id}>{children}</span>
      {trailing}
    </div>
  );
}
