import { type ReactNode, useId } from 'react';
import { useStrings } from '../lib/i18n';
import { cx } from './cx';
import { IconButton } from './IconButton';
import { uiStrings } from './strings';
import { Tooltip } from './Tooltip';

export interface SettingsCardProps {
  /** The subsection label above the card, in meta type. */
  readonly label?: string;
  /** Something at the end of the label line: a count, a small action. */
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}

/** A card of radius 10 that groups rows, with hairlines between them. */
export function SettingsCard({ label, trailing, children, className }: SettingsCardProps) {
  const id = useId();
  return (
    <section
      className={cx('ui-settings-group', className)}
      aria-labelledby={label === undefined ? undefined : id}
    >
      {label !== undefined && (
        <div className="ui-settings-head">
          <h3 id={id} className="ui-settings-label">
            {label}
          </h3>
          {trailing}
        </div>
      )}
      <div className="ui-settings-card">{children}</div>
    </section>
  );
}

export interface SettingsRowProps {
  /** Names the thing. */
  readonly label: ReactNode;
  /** A glyph or a mark before the label (a tool's mark, a site's icon). */
  readonly leading?: ReactNode;
  /** Quiet text after the label, on the same line: a version, a count. */
  readonly detail?: ReactNode;
  /** The explanation, shown when the label is hovered. This is where explanations live. */
  readonly tip?: ReactNode;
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
  readonly children?: ReactNode | ((labelId: string) => ReactNode);
  /** `stack` puts the control under the label, across the card: pickers with previews, lists. */
  readonly layout?: 'inline' | 'stack';
  /** Marks the row for search: `Enter` on a result pulses it twice. */
  readonly pulse?: boolean;
  readonly id?: string;
  readonly className?: string;
}

/** Label left, control right, at least 44 px. Under 420 px of card the control moves below. */
export function SettingsRow({
  label,
  leading,
  detail,
  tip,
  helper,
  onReset,
  defaultText,
  children,
  layout = 'inline',
  pulse,
  id,
  className,
}: SettingsRowProps) {
  const s = useStrings(uiStrings);
  const labelId = useId();
  const name = <span id={labelId}>{label}</span>;
  return (
    <div
      id={id}
      className={cx('ui-settings-row', className)}
      data-layout={layout}
      data-pulse={pulse ? '' : undefined}
    >
      <div className="ui-settings-text">
        <div className="ui-settings-name">
          {leading}
          {tip === undefined ? (
            name
          ) : (
            <Tooltip label={tip} side="top" align="start">
              {name}
            </Tooltip>
          )}
          {detail !== undefined && <span className="ui-settings-detail">{detail}</span>}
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
      {children !== undefined && (
        <div className="ui-settings-control">
          {typeof children === 'function' ? children(labelId) : children}
        </div>
      )}
    </div>
  );
}
