import { Switch as Base } from '@base-ui/react/switch';
import { cx } from './cx';

export interface SwitchProps {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** Name it with `label`, or point `labelledBy` at the element that does. */
  readonly label?: string;
  readonly labelledBy?: string;
  readonly id?: string;
  readonly className?: string;
}

/** 30 × 18 with a 14 px thumb. On is the accent. */
export function Switch({
  checked,
  onCheckedChange,
  disabled,
  label,
  labelledBy,
  id,
  className,
}: SwitchProps) {
  return (
    <Base.Root
      id={id}
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
      disabled={disabled}
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cx('ui-switch', className)}
    >
      <Base.Thumb className="ui-switch-thumb" />
    </Base.Root>
  );
}
