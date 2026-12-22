/**
 * The stage a thread plays on: the timeline, and the dock that floats over
 * its end — the message pill, and above it the small things that say what the
 * thread is doing. The timeline runs to the stage's edges and scrolls under
 * the dock; the stage measures the dock so the last message always clears it.
 * An empty thread is the same stage with the pill in the middle; on the first
 * message the pill travels down to where it will stay.
 */
import {
  Children,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useStrings } from '../../lib/i18n';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { Icon, type IconName } from '../../ui/Icon';
import { OpenSideProvider } from '../../ui/open-side';
import { AppMark } from '../motif/mark/AppMark';
import { TasksChip } from './Plan';
import { StageContext, type StageLink } from './stage';
import { threadStrings } from './strings';
import { sameProgress, type TaskProgress } from './tasks';

export interface ThreadSuggestion {
  readonly id: string;
  readonly text: string;
  readonly icon?: IconName;
  /** Why it is offered, after its words: "Failed", "Changes to review". */
  readonly note?: string;
  /** The glyph and the note say it in the color of the state. */
  readonly tone?: 'ok' | 'bad' | 'warn';
}

export interface ThreadStageProps {
  /** Nothing has been said yet: the bigger composer sits a little below the middle, under a greeting. */
  readonly empty: boolean;
  /** The composer. It is the same element in both states, so it can travel. */
  readonly composer: ReactNode;
  /**
   * What floats above the composer when the thread is not empty (the status
   * line, a notice). Each piece is drawn as its own chip of glass: it paints
   * nothing itself.
   */
  readonly status?: ReactNode;
  /** The words above the composer of an empty thread. */
  readonly greeting?: ReactNode;
  /**
   * The project the first message goes to, as the box under the question has it chosen: the
   * question names it and the app's mark stands above it. `null`: a conversation without a
   * folder, asked its own question. Left out, the greeting is the caller's (or the plain one).
   */
  readonly project?: string | null;
  /**
   * Makes the project's name in the question a control: given the name's button, returns it
   * inside the project picker (the one the strip under the box opens).
   */
  readonly projectMenu?: (trigger: ReactElement<Record<string, unknown>>) => ReactNode;
  /**
   * One quiet line just above the composer of an empty thread: what the first
   * message would meet (the tool near its plan's limit). It paints nothing and
   * leaves with the first message; nothing is drawn while it renders nothing.
   */
  readonly note?: ReactNode;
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
/** The app's mark above a new thread's question: the screen's centre, not a logo wall (`--space-40`). */
const MARK_SIZE = 40;

/** The pieces of a status: a fragment's children, one by one. */
function piecesOf(status: ReactNode): ReactNode[] {
  if (isValidElement<{ children?: ReactNode }>(status) && status.type === Fragment) {
    return Children.toArray(status.props.children);
  }
  return Children.toArray(status);
}

/** Where the name goes in a sentence the strings build around it. */
const NAME_SLOT = '\u0000';

/** A sentence with a name in it; the name a control when `menu` makes one of its button. */
function Named({
  words,
  name,
  menu,
}: {
  readonly words: (name: string) => string;
  readonly name: string;
  readonly menu?: (trigger: ReactElement<Record<string, unknown>>) => ReactNode;
}) {
  if (menu === undefined) return words(name);
  const [before = '', after = ''] = words(NAME_SLOT).split(NAME_SLOT);
  return (
    <>
      {before}
      {menu(
        <button type="button" className="th-greeting-project" data-control="greeting-project">
          {name}
        </button>,
      )}
      {after}
    </>
  );
}

export function ThreadStage({
  empty,
  composer,
  status,
  greeting,
  project,
  projectMenu,
  note,
  suggestions = [],
  onSuggestion,
  background,
  children,
  className,
}: ThreadStageProps) {
  const s = useStrings(threadStrings);
  const stage = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const was = useRef(empty);
  const from = useRef<DOMRect | null>(null);
  // Where the composer is before the state changes: read while the old layout still stands.
  if (was.current !== empty && pill.current !== null && from.current === null) {
    from.current = pill.current.getBoundingClientRect();
  }

  useLayoutEffect(() => {
    if (was.current === empty) return;
    was.current = empty;
    const element = dock.current;
    const field = pill.current;
    const first = from.current;
    from.current = null;
    if (element === null || field === null || first === null) return;
    // The pill is what is followed: what floats above it is new and has nowhere to come from.
    // Its bottom edge, not its top: the pill changes size on the way (a new thread's is bigger),
    // and docked its bottom is where it will stay while the size settles over the same time.
    const travel = first.bottom - field.getBoundingClientRect().bottom;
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

  // How much of the stage's end the dock covers: the timeline pads itself by it.
  useLayoutEffect(() => {
    const root = stage.current;
    const whole = dock.current;
    const field = pill.current;
    if (root === null || whole === null || field === null) return;
    if (empty) {
      root.style.removeProperty('--th-dock-h');
      root.style.removeProperty('--th-pill-h');
      root.style.removeProperty('--th-foot-h');
      delete root.dataset.chips;
      return;
    }
    let last = '';
    const measure = (): void => {
      const bottom = whole.getBoundingClientRect().bottom;
      const height = Math.ceil(whole.offsetHeight);
      // The pill is the piece of glass; what stands under it (the row of project and branch) is
      // words on the surface, so the thread is gone before it reaches them.
      const pillBox = (field.querySelector('.ui-glass') ?? field).getBoundingClientRect();
      const pillHeight = Math.ceil(bottom - pillBox.top);
      const footHeight = Math.max(0, Math.floor(bottom - pillBox.bottom));
      if (last === `${height} ${pillHeight} ${footHeight}`) return;
      last = `${height} ${pillHeight} ${footHeight}`;
      root.style.setProperty('--th-dock-h', `${height}px`);
      root.style.setProperty('--th-pill-h', `${pillHeight}px`);
      root.style.setProperty('--th-foot-h', `${footHeight}px`);
      // Chips stand above the pill: the fade under the dock starts above them (thread.css).
      if (height > pillHeight) root.dataset.chips = '';
      else delete root.dataset.chips;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(whole);
    observer.observe(field);
    return () => {
      observer.disconnect();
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

  // The plan the thread works through: the timeline on this stage reports it.
  const [tasks, setTasks] = useState<TaskProgress | null>(null);
  const link = useMemo<StageLink>(
    () => ({
      reportTasks: (next) => setTasks((before) => (sameProgress(before, next) ? before : next)),
    }),
    [],
  );

  const pieces = empty ? [] : piecesOf(status);
  const furnished = !empty && (tasks !== null || pieces.length > 0);

  return (
    <StageContext.Provider value={link}>
      <div ref={stage} className={cx('th-stage', className)} data-empty={empty ? '' : undefined}>
        {background !== undefined && (empty || backdrop) && (
          <div className="th-stage-back" data-leaving={empty ? undefined : ''} aria-hidden="true">
            {background}
          </div>
        )}
        <div className="th-stage-body">{children}</div>
        <div ref={dock} className="th-dock">
          {empty &&
            (project === undefined ? (
              <h1 className="th-greeting">{greeting ?? s.greeting}</h1>
            ) : (
              <h1 className="th-greeting" data-marked="">
                {/* Both take their place again when the project changes: the mark settles once, the words fade in. */}
                <span key={`mark:${project ?? ''}`} className="th-greeting-mark">
                  <AppMark size={MARK_SIZE} />
                </span>
                <span key={`words:${project ?? ''}`} className="th-greeting-words">
                  {project === null ? (
                    s.greetingFree
                  ) : (
                    <Named
                      words={s.greetingIn}
                      name={project}
                      {...(projectMenu === undefined ? {} : { menu: projectMenu })}
                    />
                  )}
                </span>
              </h1>
            ))}
          {furnished && (
            <div className="th-furniture">
              {tasks !== null && <TasksChip progress={tasks} />}
              {pieces.map((piece) => (
                <div key={isValidElement(piece) ? piece.key : null} className="th-furn ui-glass">
                  {piece}
                </div>
              ))}
            </div>
          )}
          {empty && note !== undefined && <div className="th-stage-note">{note}</div>}
          <div ref={pill} className="th-dock-pill">
            {/* Mid-stage the pill has its greeting above it and the room below. */}
            <OpenSideProvider value={empty ? 'bottom' : 'top'}>{composer}</OpenSideProvider>
          </div>
          {empty && suggestions.length > 0 && (
            <ul className="th-suggestions" aria-label={s.suggestions}>
              {suggestions.slice(0, MOST_SUGGESTIONS).map((suggestion) => (
                <li key={suggestion.id}>
                  <button
                    type="button"
                    className="th-suggestion"
                    data-tone={suggestion.tone}
                    onClick={() => onSuggestion?.(suggestion)}
                  >
                    {suggestion.icon !== undefined && <Icon name={suggestion.icon} size={16} />}
                    <span className="th-suggestion-text">{suggestion.text}</span>
                    {suggestion.note !== undefined && (
                      <span className="th-suggestion-note">{suggestion.note}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </StageContext.Provider>
  );
}

export type EmptyThreadProps = Omit<ThreadStageProps, 'empty' | 'children' | 'status'>;

/** A thread before its first message: greeting, composer, a few places to start. */
export function EmptyThread(props: EmptyThreadProps) {
  return <ThreadStage {...props} empty />;
}
