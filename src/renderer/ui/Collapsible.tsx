import { Collapsible as Base } from '@base-ui/react/collapsible';
import type { ReactNode } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';

export interface CollapsibleProps {
  /** The line that opens and closes it. */
  readonly title: ReactNode;
  /** Something at the end of the title line (a count, a time). */
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

/**
 * One quiet line that opens on demand. The height travels 200 ms, the content
 * fades 150 ms, the chevron turns 150 ms; by keyboard and under reduced
 * motion it simply opens.
 */
export function Collapsible({
  title,
  trailing,
  children,
  open,
  defaultOpen,
  onOpenChange,
  disabled,
  className,
}: CollapsibleProps) {
  return (
    <Base.Root
      {...(open === undefined ? {} : { open })}
      {...(defaultOpen === undefined ? {} : { defaultOpen })}
      {...(onOpenChange === undefined
        ? {}
        : { onOpenChange: (next: boolean) => onOpenChange(next) })}
      disabled={disabled}
      className={cx('ui-collapse', className)}
    >
      <Base.Trigger className="ui-collapse-trigger">
        <Icon name="chevron-right" size={12} />
        <span className="ui-row-title">{title}</span>
        {trailing !== undefined && <span className="ui-row-trail">{trailing}</span>}
      </Base.Trigger>
      <Base.Panel className="ui-collapse-panel">{children}</Base.Panel>
    </Base.Root>
  );
}
