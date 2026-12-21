import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
} from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  /** Tab semantics only: the ids of the tab and of the panel it shows. */
  readonly id?: string;
  readonly controls?: string;
}

export interface SegmentedProps<T extends string> {
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  /** Two to four options. Segments are equal in width, so the thumb only travels. */
  readonly options: readonly SegmentedOption<T>[];
  /** Names the group. */
  readonly label: string;
  /** `radio` picks a value; `tabs` switches what is shown. */
  readonly semantics?: 'radio' | 'tabs';
  readonly shape?: 'rounded' | 'pill';
  readonly block?: boolean;
  readonly className?: string;
}

/** 28 px, with a thumb that slides to the active segment. */
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  label,
  semantics = 'radio',
  shape = 'rounded',
  block,
  className,
}: SegmentedProps<T>) {
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const tabs = semantics === 'tabs';

  const onKeyDown = (event: KeyboardEvent): void => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    for (let offset = 1; offset <= options.length; offset++) {
      const next = options[(index + step * offset + options.length * offset) % options.length];
      if (next === undefined || next.disabled) continue;
      onValueChange(next.value);
      buttons.current.get(next.value)?.focus();
      return;
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the group carries the arrow keys of its segments
    <div
      {...(tabs ? { role: 'tablist' } : { role: 'radiogroup' })}
      {...{ 'aria-label': label }}
      className={cx('ui-seg', className)}
      data-shape={shape}
      data-block={block ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      <span
        className="ui-seg-thumb"
        style={{ '--count': options.length, '--index': index } as CSSProperties}
      />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(element) => {
              if (element) buttons.current.set(option.value, element);
              else buttons.current.delete(option.value);
            }}
            type="button"
            id={option.id}
            aria-controls={option.controls}
            {...(tabs
              ? { role: 'tab', 'aria-selected': selected }
              : { role: 'radio', 'aria-checked': selected })}
            tabIndex={selected ? 0 : -1}
            disabled={option.disabled}
            className="ui-seg-item"
            // What is shown changes as the button goes down, as every tab of the system does: a
            // press lasts about a tenth of a second, and waiting for its end is felt.
            {...(tabs
              ? {
                  onPointerDown: (event: PointerEvent) => {
                    if (event.button === 0 && !selected) onValueChange(option.value);
                  },
                }
              : {})}
            onClick={() => {
              if (!tabs || !selected) onValueChange(option.value);
            }}
          >
            {option.icon !== undefined && <Icon name={option.icon} filled={selected} />}
            <span className="ui-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
