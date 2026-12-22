import { type ReactElement, type ReactNode, useState } from 'react';
import { Button, type ButtonProps } from './Button';
import { cx } from './cx';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { Tooltip } from './Tooltip';

export interface SplitButtonProps extends Omit<ButtonProps, 'iconEnd' | 'block' | 'fill'> {
  /** Names the chevron segment, e.g. "More git actions". */
  readonly menuLabel: string;
  /** The menu items behind the chevron. */
  readonly menu: ReactNode;
  /** What the press does besides what the label says, on hover: the label stays the outcome. */
  readonly tip?: string | undefined;
  /**
   * The menu is not made yet (a line of many nobody came to, `asked.ts`): the chevron looks and is
   * named the same, and a press that comes first makes it, open.
   */
  readonly later?: boolean;
  readonly variant?: 'primary' | 'outline' | 'quiet';
  readonly size?: 28 | 32 | 36;
}

/** One action, a divider, and a chevron segment that opens the related actions. Used for the git action. */
export function SplitButton({
  menuLabel,
  menu,
  tip,
  later = false,
  variant = 'primary',
  size = 28,
  className,
  ...rest
}: SplitButtonProps): ReactElement {
  const [pressed, setPressed] = useState(false);
  const made = !later || pressed;
  const action = <Button {...rest} variant={variant} size={size} />;
  const chevron = (
    <Button
      variant={variant}
      size={size}
      aria-label={menuLabel}
      disabled={rest.disabled}
      data-later="menu"
      {...(made
        ? {}
        : {
            'aria-haspopup': 'menu' as const,
            'aria-expanded': false,
            onClick: () => setPressed(true),
          })}
    >
      <Icon name="chevron-down" size={12} />
    </Button>
  );
  return (
    <span className={cx('ui-split', className)}>
      {tip === undefined ? action : <Tooltip label={tip}>{action}</Tooltip>}
      <span className="ui-split-divider" data-variant={variant} />
      {made ? (
        <Menu align="end" startOpen={pressed} trigger={chevron}>
          {menu}
        </Menu>
      ) : (
        chevron
      )}
    </span>
  );
}
