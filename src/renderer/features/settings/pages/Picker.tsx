import type { KeyboardEvent, ReactNode } from 'react';

export interface PickerOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** What the choice looks like: a small picture of it. */
  readonly preview: ReactNode;
}

export interface PickerProps<T extends string> {
  readonly options: readonly PickerOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  /** The id of the row's label. */
  readonly labelledBy: string;
  /** `swatch` draws small round choices without names (colors). */
  readonly look?: 'card' | 'swatch';
  /** The choices share the row's width in equal parts. */
  readonly fill?: boolean;
  /** Something after the choices that belongs to the group (a custom color). */
  readonly children?: ReactNode;
}

/** A choice made by picture: one of a few previews. Arrows move and choose, as radios do. */
export function Picker<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
  look = 'card',
  fill = false,
  children,
}: PickerProps<T>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!forward && !back) return;
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = radios.indexOf(event.target as HTMLElement);
    if (at === -1) return;
    event.preventDefault();
    const next = radios[(at + (forward ? 1 : -1) + radios.length) % radios.length];
    next?.focus();
    next?.click();
  };
  const chosen = options.some((option) => option.value === value);
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="settings-picker"
      data-look={look}
      data-fill={fill ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a radio drawn as a picture
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={look === 'swatch' ? option.label : undefined}
            title={look === 'swatch' ? option.label : undefined}
            tabIndex={checked || (!chosen && index === 0) ? 0 : -1}
            className="settings-pick"
            onClick={() => {
              if (!checked) onChange(option.value);
            }}
          >
            <span className="settings-pick-frame">{option.preview}</span>
            {look === 'card' && <span className="settings-pick-name">{option.label}</span>}
          </button>
        );
      })}
      {children}
    </div>
  );
}
