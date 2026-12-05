import { Fragment, type ReactNode } from 'react';
import { cx } from './cx';

export interface BreadcrumbProps {
  /** From the outside in: project, then thread. The last one is what is open. */
  readonly items: readonly ReactNode[];
  readonly className?: string;
}

/** A quiet path. Each part truncates; the last one reads a little stronger. */
export function Breadcrumb({ items, className }: BreadcrumbProps) {
  return (
    <div className={cx('ui-crumbs', className)}>
      {items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a path is positional
        <Fragment key={index}>
          {index > 0 && <i aria-hidden="true">/</i>}
          <span>{item}</span>
        </Fragment>
      ))}
    </div>
  );
}
