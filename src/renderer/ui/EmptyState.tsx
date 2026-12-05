import type { ReactNode } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export interface EmptyStateProps {
  /** 20 px, the only place that size is used. */
  readonly icon?: IconName;
  readonly title?: ReactNode;
  /** One quiet line that says what to do next. */
  readonly line?: ReactNode;
  /** At most one action. */
  readonly action?: ReactNode;
  /** `sm` sits at the top of a list (a sidebar); the default centers itself in a surface. */
  readonly size?: 'md' | 'sm';
  readonly className?: string;
}

/** Every list and surface has one. */
export function EmptyState({ icon, title, line, action, size = 'md', className }: EmptyStateProps) {
  return (
    <div className={cx('ui-empty', className)} data-size={size}>
      {icon !== undefined && <Icon name={icon} size={20} />}
      {title !== undefined && <p className="ui-empty-title">{title}</p>}
      {line !== undefined && <p className="ui-empty-line">{line}</p>}
      {action}
    </div>
  );
}
