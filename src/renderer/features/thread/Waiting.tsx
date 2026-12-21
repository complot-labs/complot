import { type RefObject, useEffect, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { threadStrings } from './strings';

export interface WaitingChipProps {
  /** The thread's stage: the card that waits is in it. */
  readonly stage: RefObject<HTMLElement | null>;
  /** The thread waits for the person. */
  readonly waiting: boolean;
}

/** The newest card that waits, in the thread of this stage. */
function cardOf(stage: HTMLElement | null): HTMLElement | null {
  const cards = stage?.querySelectorAll<HTMLElement>('.th-scroll .th-request') ?? [];
  return cards[cards.length - 1] ?? null;
}

/**
 * "Waiting for you" above the message box, only while the card that waits is out of sight: a
 * press brings it back. With the card on screen the card says it, and nothing else does.
 */
export function WaitingChip({ stage, waiting }: WaitingChipProps) {
  const s = useStrings(threadStrings);
  const [away, setAway] = useState(false);
  useEffect(() => {
    const card = waiting ? cardOf(stage.current) : null;
    const root = card?.closest('.th-scroll') ?? null;
    if (card === null || root === null) {
      setAway(false);
      return;
    }
    // Under the header or the dock is out of sight too: a card counts as seen by its middle part.
    const observer = new IntersectionObserver(
      (entries) => setAway(entries.at(-1)?.isIntersecting === false),
      { root, rootMargin: '-64px 0px -120px 0px' },
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [stage, waiting]);
  if (!waiting || !away) return null;
  return (
    <button
      type="button"
      className="th-waiting"
      data-chip="own"
      data-control="waiting"
      onClick={() => cardOf(stage.current)?.scrollIntoView({ block: 'center' })}
    >
      <Icon name="arrow-up" size={14} />
      {s.statusWaiting}
    </button>
  );
}
