import type { ReactNode } from 'react';
import { ChevronControl } from './ChevronControl';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { Menu, MenuRadioGroup, MenuRadioItem } from './Menu';
import type { Align } from './Tooltip';

export interface SelectOption<T extends string> {
  readonly value: T;
  /** Shown exactly as given: words that belong to a tool are never rewritten. */
  readonly label: string;
  /**
   * What the row is besides its label, in the second ink after it (a value first, then where
   * it comes from). Only in the list: the closed control shows the label.
   */
  readonly detail?: string;
  readonly icon?: IconName;
  /** A custom leading glyph, such as a provider mark. */
  readonly leading?: ReactNode;
  readonly disabled?: boolean;
}

export interface SelectProps<T extends string> {
  readonly value: T | null;
  readonly onValueChange: (value: T) => void;
  readonly options: readonly SelectOption<T>[];
  /** Names the control for assistive technology. */
  readonly label?: string;
  readonly labelledBy?: string;
  /** Shown when nothing is chosen. */
  readonly placeholder?: string;
  /** `well` in settings and forms; `chevron` in toolbars and the composer (a word and a chevron, no box). */
  readonly look?: 'well' | 'chevron';
  readonly size?: 28 | 32;
  readonly block?: boolean;
  readonly disabled?: boolean;
  readonly align?: Align;
  readonly id?: string;
  readonly className?: string;
}

/** Past this many options the menu gets a filter row. */
const FILTER_ABOVE = 10;

/** One of a list, behind a menu. The current value carries the check. */
export function Select<T extends string>({
  value,
  onValueChange,
  options,
  label,
  labelledBy,
  placeholder,
  look = 'well',
  size = 28,
  block,
  disabled,
  align = look === 'well' ? 'end' : 'start',
  id,
  className,
}: SelectProps<T>) {
  const current = options.find((option) => option.value === value);
  const text = current?.label ?? placeholder ?? '';
  const naming = {
    'aria-label': label === undefined ? undefined : `${label}: ${text}`,
    'aria-labelledby': labelledBy,
  };
  // Among rows with a glyph, a row with none keeps its place empty: the words share one edge.
  const glyphs = options.some(
    (option) => option.icon !== undefined || option.leading !== undefined,
  );
  const trigger =
    look === 'chevron' ? (
      <ChevronControl
        id={id}
        className={className}
        disabled={disabled}
        label={text}
        mark={current?.leading}
        {...(current?.icon === undefined ? {} : { icon: current.icon })}
        {...naming}
      />
    ) : (
      <button
        type="button"
        id={id}
        disabled={disabled}
        className={cx('ui-select', className)}
        data-size={size}
        data-block={block ? '' : undefined}
        data-placeholder={current === undefined ? '' : undefined}
        {...naming}
      >
        {current?.leading}
        {current?.icon !== undefined && <Icon name={current.icon} />}
        <span className="ui-select-value">{text}</span>
        <Icon name="chevron-down" size={12} />
      </button>
    );
  return (
    <Menu
      trigger={trigger}
      align={align}
      filter={options.length > FILTER_ABOVE}
      {...(label === undefined ? {} : { filterLabel: label })}
    >
      <MenuRadioGroup value={value} onValueChange={onValueChange}>
        {options.map((option) => (
          <MenuRadioItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            leading={
              option.leading ??
              // A tool's mark is a glyph too: "The first tool that can" lines up with the names.
              (glyphs && option.icon === undefined ? (
                <span className="ui-menu-no-glyph" aria-hidden="true" />
              ) : undefined)
            }
            {...(option.icon === undefined ? {} : { icon: option.icon })}
            {...(option.detail === undefined ? {} : { detail: option.detail })}
          >
            {option.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}
