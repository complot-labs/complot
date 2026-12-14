import { Popover as Base } from '@base-ui/react/popover';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { cx } from './cx';
import type { Align, Side } from './Tooltip';

export interface PopoverProps {
  readonly trigger: ReactElement<Record<string, unknown>>;
  /** Names the popover; shown as a small heading unless `hideTitle`. */
  readonly title?: string;
  readonly hideTitle?: boolean;
  readonly children: ReactNode;
  readonly side?: Side;
  readonly align?: Align;
  /** What the popover is placed against, when its trigger sits inside a surface it must clear. */
  readonly anchor?: RefObject<Element | null>;
  /** The surface it stays inside (a side panel), instead of the window. */
  readonly boundary?: Element | null;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** What takes the focus when it opens (a search field); the first control otherwise. */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  readonly className?: string;
}

/** The menu's surface, for pickers and small forms. At most 360 px wide. */
export function Popover({
  trigger,
  title,
  hideTitle,
  children,
  side = 'bottom',
  align = 'start',
  anchor,
  boundary,
  open,
  onOpenChange,
  initialFocus,
  className,
}: PopoverProps) {
  return (
    <Base.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined
        ? {}
        : { onOpenChange: (next: boolean) => onOpenChange(next) })}
    >
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          {...(anchor === undefined ? {} : { anchor })}
          {...(boundary == null ? {} : { collisionBoundary: boundary })}
        >
          <Base.Popup
            className={cx('ui-popover ui-glass', className)}
            data-weight="thick"
            aria-label={hideTitle ? title : undefined}
            {...(initialFocus === undefined ? {} : { initialFocus })}
          >
            {title !== undefined && !hideTitle && (
              <Base.Title className="ui-popover-title">{title}</Base.Title>
            )}
            {children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
