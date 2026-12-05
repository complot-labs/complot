/**
 * The stage a thread plays on: the timeline, and the composer under it. An
 * empty thread is the same stage with the composer in the middle; on the first
 * message the composer travels down to where it will stay.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { Icon, type IconName } from '../../ui/Icon';
import { threadStrings } from './strings';

export interface ThreadSuggestion {
  readonly id: string;
  readonly text: string;
  readonly icon?: IconName;
}

export interface ThreadStageProps {
  /** Nothing has been said yet: the composer sits at 38 % of the height, under a greeting. */
  readonly empty: boolean;
  /** The composer. It is the same element in both states, so it can travel. */
  readonly composer: ReactNode;
  /** The line above the composer (the status line), when the thread is not empty. */
  readonly status?: ReactNode;
  /** The words above the composer of an empty thread. */
  readonly greeting?: ReactNode;
  /** Up to three things to start from. */
  readonly suggestions?: readonly ThreadSuggestion[];
  readonly onSuggestion?: (suggestion: ThreadSuggestion) => void;
  /** Something quiet behind an empty thread. It dissolves on the first message. */
  readonly background?: ReactNode;
  /** The timeline. */
  readonly children?: ReactNode;
  readonly className?: string;
}

const MOST_SUGGESTIONS = 3;

export function ThreadStage({
  empty,
  composer,
  status,
  greeting,
  suggestions = [],
  onSuggestion,
  background,
  children,
  className,
}: ThreadStageProps) {
  const s = useStrings(threadStrings);
  const dock = useRef<HTMLDivElement>(null);
  const was = useRef(empty);
  const from = useRef<DOMRect | null>(null);
  // Where the composer is before the state changes: read while the old layout still stands.
  if (was.current !== empty && dock.current !== null && from.current === null) {
    from.current = dock.current.getBoundingClientRect();
  }

  useLayoutEffect(() => {
    if (was.current === empty) return;
    was.current = empty;
    const element = dock.current;
    const first = from.current;
    from.current = null;
    if (element === null || first === null) return;
    const travel = first.top - element.getBoundingClientRect().top;
    if (Math.abs(travel) < 1) return;
    // First, last, invert, play: the composer starts where it was and travels by transform alone.
    element.removeAttribute('data-travel');
    element.style.transform = `translateY(${travel}px)`;
    void element.offsetHeight;
    element.setAttribute('data-travel', '');
    element.style.transform = '';
    const settle = (): void => element.removeAttribute('data-travel');
    const timer = setTimeout(settle, MOTION.slide * 2);
    element.addEventListener('transitionend', settle, { once: true });
    return () => {
      clearTimeout(timer);
      element.removeEventListener('transitionend', settle);
      settle();
    };
  }, [empty]);

  const [backdrop, setBackdrop] = useState(empty);
  useEffect(() => {
    if (empty) {
      setBackdrop(true);
      return;
    }
    const timer = setTimeout(() => setBackdrop(false), MOTION.slide * 2);
    return () => clearTimeout(timer);
  }, [empty]);

  return (
    <div className={cx('th-stage', className)} data-empty={empty ? '' : undefined}>
      {background !== undefined && (empty || backdrop) && (
        <div className="th-stage-back" data-leaving={empty ? undefined : ''} aria-hidden="true">
          {background}
        </div>
      )}
      <div className="th-stage-body">{children}</div>
      <div ref={dock} className="th-dock">
        {empty && <h1 className="th-greeting">{greeting ?? s.greeting}</h1>}
        {!empty && status}
        {composer}
        {empty && suggestions.length > 0 && (
          <ul className="th-suggestions" aria-label={s.suggestions}>
            {suggestions.slice(0, MOST_SUGGESTIONS).map((suggestion) => (
              <li key={suggestion.id}>
                <button
                  type="button"
                  className="th-suggestion"
                  onClick={() => onSuggestion?.(suggestion)}
                >
                  {suggestion.icon !== undefined && <Icon name={suggestion.icon} size={14} />}
                  <span>{suggestion.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export type EmptyThreadProps = Omit<ThreadStageProps, 'empty' | 'children' | 'status'>;

/** A thread before its first message: greeting, composer, a few places to start. */
export function EmptyThread(props: EmptyThreadProps) {
  return <ThreadStage {...props} empty />;
}
