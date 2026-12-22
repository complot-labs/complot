import { cx } from './cx';
import { Icon, type IconName } from './Icon';

/** The states a thing can be in, each with its own shape (docs/design.md §3). */
const MARKS = {
  unread: 'dot',
  needs: 'circle-alert',
  failed: 'circle-x',
  done: 'circle-check',
  partly: 'circle-minus',
  waiting: 'clock',
  paused: 'circle-pause',
  stopped: 'circle-slash',
  todo: 'circle-dashed',
} as const satisfies Record<string, IconName>;

export type MarkedState = keyof typeof MARKS;

export interface StateMarkProps {
  readonly state: MarkedState;
  /** What it says to someone who does not see it; omit it when the words are beside it. */
  readonly label?: string;
  readonly size?: 12 | 14 | 16;
  /** It takes the place of the sign of work now, in front of the person: it opens to its size once. */
  readonly landing?: boolean;
  readonly className?: string;
}

/** A state as its glyph in its own color: the shape alone says which it is. */
export function StateMark({ state, label, size = 12, landing = false, className }: StateMarkProps) {
  return (
    <span
      className={cx('ui-state', className)}
      data-state={state}
      data-landing={landing ? '' : undefined}
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      <Icon name={MARKS[state]} size={size} />
    </span>
  );
}
