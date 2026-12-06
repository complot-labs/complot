import { Fragment, type ReactNode } from 'react';
import { cx } from './cx';

export interface BreadcrumbProps {
  /** From the outside in: project, then thread. The last one is what is open. */
  readonly items: readonly ReactNode[];
  /**
   * A header on screen already shows the last part (and is where it is renamed): the path
   * leaves it out and says only where the thing lives. A name is written once per screen.
   */
  readonly headed?: boolean;
  readonly className?: string;
}

/** A quiet path. Each part truncates; the last one, the name of what is open, reads stronger. */
export function Breadcrumb({ items, headed = false, className }: BreadcrumbProps) {
  const parts = headed ? items.slice(0, -1) : items;
  if (parts.length === 0) return null;
  return (
    <div className={cx('ui-crumbs', className)} data-headed={headed ? '' : undefined}>
      {parts.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a path is positional
        <Fragment key={index}>
          {index > 0 && <i aria-hidden="true">/</i>}
          <span>{item}</span>
        </Fragment>
      ))}
    </div>
  );
}
