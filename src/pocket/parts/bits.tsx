import type { ReactNode } from 'react';
import { ProviderMark } from '../../renderer/assets/marks/ProviderMark';
import { WorkingIndicator } from '../../renderer/features/motif/indicator/WorkingIndicator';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { RelativeTime } from '../../renderer/ui/RelativeTime';
import { back } from '../nav';
import { pocketStrings } from '../strings';

/** The tool by its maker's own mark; a plain shell by the prompt. */
export function Mark({
  tool,
  size = 18,
}: {
  readonly tool: string | null;
  readonly size?: number;
}) {
  return tool === null ? (
    <Icon name="terminal" size={size} />
  ) : (
    <ProviderMark id={tool} size={size} />
  );
}

export type SignState = 'needs' | 'working' | 'unread' | null;

/** What a row says of itself: work under way, a question, or something not seen yet. */
export function Sign({ state }: { readonly state: SignState }) {
  const s = useStrings(pocketStrings);
  if (state === 'working') return <WorkingIndicator size={14} pattern="work" label={s.working} />;
  if (state === 'needs') {
    return <i className="pk-dot" data-tone="warn" role="img" aria-label={s.needsYou} />;
  }
  if (state === 'unread') return <i className="pk-dot" role="img" aria-label={s.done} />;
  return null;
}

interface EntryProps {
  /** The mark of a tool in its well, or a character that needs none. */
  readonly lead: ReactNode;
  readonly name: string;
  readonly second: ReactNode;
  readonly at: number | null;
  readonly state: SignState;
  readonly onOpen: () => void;
}

/** One row of a list: who, what it is about, how it stands. */
export function Entry({ lead, name, second, at, state, onOpen }: EntryProps) {
  return (
    <button type="button" className="pk-entry" onClick={onOpen}>
      <span className="pk-lead">{lead}</span>
      <span className="pk-words">
        <b>{name}</b>
        <small>{second}</small>
      </span>
      <span className="pk-end">
        <Sign state={state} />
        {state !== 'working' && at !== null && <RelativeTime date={at} tip={false} />}
      </span>
    </button>
  );
}

interface HeadProps {
  readonly title: string;
  readonly under: ReactNode;
  readonly face?: ReactNode;
  readonly children?: ReactNode;
}

/** The head of a screen: the way back, what it is, and at most one thing to press. */
export function Head({ title, under, face, children }: HeadProps) {
  const s = useStrings(pocketStrings);
  return (
    <header className="pk-head">
      <button type="button" className="pk-back" aria-label={s.back} onClick={back}>
        <Icon name="chevron-left" size={24} />
      </button>
      {face}
      <span className="pk-words">
        <h1>{title}</h1>
        <small>{under}</small>
      </span>
      {children}
    </header>
  );
}

/** The main button of a screen or a card, whole width. */
export function Wide({
  main = false,
  disabled = false,
  busy = false,
  onPress,
  children,
}: {
  readonly main?: boolean;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="pk-button"
      data-main={main ? '' : undefined}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={onPress}
    >
      {busy && <WorkingIndicator size={14} pattern="work" />}
      {children}
    </button>
  );
}

/** Keeps the keyboard up while something beside the field is pressed. */
export const keepField = (event: { preventDefault(): void }): void => event.preventDefault();
