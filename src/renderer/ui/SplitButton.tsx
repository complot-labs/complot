import type { ReactElement, ReactNode } from 'react';
import { Button, type ButtonProps } from './Button';
import { cx } from './cx';
import { Icon } from './Icon';
import { Menu } from './Menu';

export interface SplitButtonProps extends Omit<ButtonProps, 'iconEnd' | 'block' | 'fill'> {
  /** Names the chevron segment, e.g. "More git actions". */
  readonly menuLabel: string;
  /** The menu items behind the chevron. */
  readonly menu: ReactNode;
  readonly variant?: 'primary' | 'outline' | 'quiet';
  readonly size?: 28 | 32 | 36;
}

/** One action, a divider, and a chevron segment that opens the related actions. Used for the git action. */
export function SplitButton({
  menuLabel,
  menu,
  variant = 'primary',
  size = 28,
  className,
  ...rest
}: SplitButtonProps): ReactElement {
  return (
    <span className={cx('ui-split', className)}>
      <Button {...rest} variant={variant} size={size} />
      <span className="ui-split-divider" data-variant={variant} />
      <Menu
        align="end"
        trigger={
          <Button variant={variant} size={size} aria-label={menuLabel} disabled={rest.disabled}>
            <Icon name="chevron-down" size={12} />
          </Button>
        }
      >
        {menu}
      </Menu>
    </span>
  );
}
