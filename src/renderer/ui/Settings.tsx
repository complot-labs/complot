import { type ReactNode, useId } from 'react';
import { useStrings } from '../lib/i18n';
import { cx } from './cx';
import { IconButton } from './IconButton';
import { uiStrings } from './strings';

export interface SettingsCardProps {
  /** The subsection label above the card, in meta type. */
  readonly label?: string;
  readonly children: ReactNode;
  readonly className?: string;
}

/** A card of radius 10 that groups rows, with hairlines between them. */
export function SettingsCard({ label, children, className }: SettingsCardProps) {
  const id = useId();
  return (
    <section
      className={cx('ui-settings-group', className)}
      aria-labelledby={label === undefined ? undefined : id}
    >
      {label !== undefined && (
        <h3 id={id} className="ui-settings-label">
          {label}
        </h3>
      )}
      <div className="ui-settings-card">{children}</div>
    </section>
  );
}

export interface SettingsRowProps {
  /** Names the thing. */
  readonly label: string;
  /** Only for rows that grant power or cannot be undone. Everything else explains itself in a tooltip. */
  readonly helper?: ReactNode;
  /**
   * Called by the reset glyph. Pass it only while the value differs from its
   * default: the glyph exists only then.
   */
  readonly onReset?: () => void;
  /** The default in words, for the reset tooltip: "Reset to System". */
  readonly defaultText?: string;
  /** The control. It receives the row's label through `labelId`. */
  readonly children: ReactNode | ((labelId: string) => ReactNode);
  /** Marks the row for search: `Enter` on a result pulses it twice. */
  readonly pulse?: boolean;
  readonly id?: string;
  readonly className?: string;
}

/** Label left, control right, at least 44 px. Under 420 px of card the control moves below. */
export function SettingsRow({
  label,
  helper,
  onReset,
  defaultText,
  children,
  pulse,
  id,
  className,
}: SettingsRowProps) {
  const s = useStrings(uiStrings);
  const labelId = useId();
  return (
    <div id={id} className={cx('ui-settings-row', className)} data-pulse={pulse ? '' : undefined}>
      <div className="ui-settings-text">
        <div className="ui-settings-name">
          <span id={labelId}>{label}</span>
          {onReset !== undefined && (
            <IconButton
              label={defaultText === undefined ? s.reset : s.resetTo(defaultText)}
              icon="rotate-ccw"
              size={24}
              tooltipSide="top"
              onClick={onReset}
            />
          )}
        </div>
        {helper !== undefined && <p className="ui-settings-helper">{helper}</p>}
      </div>
      <div className="ui-settings-control">
        {typeof children === 'function' ? children(labelId) : children}
      </div>
    </div>
  );
}
