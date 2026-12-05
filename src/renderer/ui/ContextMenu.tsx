import { ContextMenu as Base } from '@base-ui/react/context-menu';
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';
import { MenuBody } from './Menu';

export interface ContextMenuProps {
  /** The area that answers to the secondary button (and to the menu key). */
  readonly children: ReactElement<Record<string, unknown>>;
  /** Menu items: the same parts as `Menu`. */
  readonly menu: ReactNode;
  readonly disabled?: boolean;
  readonly className?: string;
}

/** The same menu, opened where the pointer is. Everything in it is also reachable another way. */
export function ContextMenu({ children, menu, disabled, className }: ContextMenuProps) {
  if (disabled) return children;
  return (
    <Base.Root>
      <Base.Trigger render={children} />
      <Base.Portal>
        <Base.Positioner className="ui-positioner" collisionPadding={8}>
          <Base.Popup className={cx('ui-menu ui-glass', className)} data-weight="thick">
            <MenuBody filter={false} filterLabel={undefined}>
              {menu}
            </MenuBody>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
