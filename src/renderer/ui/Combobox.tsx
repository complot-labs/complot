import { Combobox as Base } from '@base-ui/react/combobox';
import { useStrings } from '../lib/i18n';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { uiStrings } from './strings';

export interface ComboboxOption {
  readonly value: string;
  readonly label: string;
}

export interface ComboboxProps {
  readonly value: string | null;
  readonly onValueChange: (value: string | null) => void;
  readonly options: readonly ComboboxOption[];
  readonly label?: string;
  readonly labelledBy?: string;
  readonly placeholder?: string;
  readonly icon?: IconName;
  readonly size?: 28 | 32;
  readonly disabled?: boolean;
  /** Shown when nothing matches what was typed. */
  readonly emptyText?: string;
  readonly id?: string;
  readonly className?: string;
}

/** A field you type in to narrow a long list, then pick from it. For branches, folders, font families. */
export function Combobox({
  value,
  onValueChange,
  options,
  label,
  labelledBy,
  placeholder,
  icon,
  size = 32,
  disabled,
  emptyText,
  id,
  className,
}: ComboboxProps) {
  const s = useStrings(uiStrings);
  const current = options.find((option) => option.value === value) ?? null;
  return (
    <Base.Root
      items={options as ComboboxOption[]}
      value={current}
      onValueChange={(next: ComboboxOption | null) => onValueChange(next?.value ?? null)}
      itemToStringLabel={(option: ComboboxOption) => option.label}
      isItemEqualToValue={(a: ComboboxOption, b: ComboboxOption) => a.value === b.value}
      disabled={disabled}
      autoHighlight
    >
      <Base.InputGroup className={cx('ui-input', className)} data-size={size}>
        {icon !== undefined && <Icon name={icon} />}
        <Base.Input
          id={id}
          aria-label={label}
          aria-labelledby={labelledBy}
          placeholder={placeholder}
          spellCheck={false}
          // Typing replaces the current choice instead of adding to it.
          onFocus={(event) => event.currentTarget.select()}
        />
        <Base.Trigger className="ui-input-end" aria-label={label ?? s.more} tabIndex={-1}>
          <Icon name="chevron-down" size={12} />
        </Base.Trigger>
      </Base.InputGroup>
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          sideOffset={6}
          align="start"
          collisionPadding={8}
        >
          <Base.Popup className="ui-menu ui-glass" data-weight="thick" data-anchor-width="">
            <Base.Empty className="ui-menu-empty">{emptyText ?? s.noMatches}</Base.Empty>
            <Base.List className="ui-menu-list">
              {(option: ComboboxOption) => (
                <Base.Item key={option.value} value={option} className="ui-menu-item">
                  <span className="ui-label">{option.label}</span>
                  <Base.ItemIndicator className="ui-menu-trail">
                    <Icon name="check" />
                  </Base.ItemIndicator>
                </Base.Item>
              )}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
