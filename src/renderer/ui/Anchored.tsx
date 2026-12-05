import { Popover as Base } from '@base-ui/react/popover';
import type { ReactNode, RefObject } from 'react';
import { cx } from './cx';
import type { Align, Side } from './Tooltip';

export interface AnchoredProps {
  readonly open: boolean;
  /** The element the surface is placed against. It did not open it and is not its trigger. */
  readonly anchor: RefObject<Element | null>;
  readonly side?: Side;
  readonly align?: Align;
  /** A press outside the surface, or Escape. */
  readonly onClose?: () => void;
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * The menu's surface placed against an element that did not open it: the list
 * a text field drives while the caret stays in the field (mentions, commands).
 * It never takes the focus and gives none back; the field keeps the keyboard
 * and says which row is active with `aria-activedescendant`.
 */
export function Anchored({
  open,
  anchor,
  side = 'top',
  align = 'start',
  onClose,
  children,
  className,
}: AnchoredProps) {
  return (
    <Base.Root
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) onClose?.();
      }}
    >
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          anchor={anchor}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
        >
          <Base.Popup
            className={cx('ui-menu ui-glass', className)}
            data-weight="thick"
            role="presentation"
            initialFocus={false}
            finalFocus={false}
          >
            {children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
