import { type RefObject, useEffect, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { threadStrings } from './strings';

/** Where the card that waits is while it is out of sight: `none` has no card in this thread. */
export type CardAway = 'above' | 'below' | 'none';

/** A row on its way to the page is there within this; past it, the card is not drawn. */
const DRAWN_MS = 150;

const stageOf = (within: RefObject<HTMLElement | null>): HTMLElement | null =>
  within.current?.closest<HTMLElement>('.th-stage') ??
  within.current?.querySelector<HTMLElement>('.th-stage') ??
  null;

/** The newest card that waits, in the thread of this stage, when its row is on the page. */
function cardOf(stage: HTMLElement | null): HTMLElement | null {
  const cards = stage?.querySelectorAll<HTMLElement>('.th-scroll .th-request') ?? [];
  return cards[cards.length - 1] ?? null;
}

/**
 * Whether the card that waits for the person is out of sight, and on which side; `null` while it
 * is seen (the card says it, and nothing else does). The card is looked for as long as the thread
 * waits: its row is drawn some frames after the thread starts to wait, leaves the page when it is
 * scrolled far away, and comes back as another element. A thread that asked (`asked`) and whose
 * card is not on the page has it at its end: that is where a question always is.
 */
export function useCardAway(
  within: RefObject<HTMLElement | null>,
  threadId: string | null,
  waiting: boolean,
  asked: boolean,
): CardAway | null {
  const [away, setAway] = useState<CardAway | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thread draws in another list
  useEffect(() => {
    setAway(null);
    const stage = waiting ? stageOf(within) : null;
    if (stage === null) return;
    let card: HTMLElement | null = null;
    let seen: IntersectionObserver | null = null;
    let late: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      const next = cardOf(stage);
      if (next !== null && next === card) return;
      seen?.disconnect();
      seen = null;
      card = next;
      clearTimeout(late);
      const root = next?.closest('.th-scroll') ?? null;
      if (next === null || root === null) {
        late = setTimeout(() => setAway(asked ? 'below' : 'none'), DRAWN_MS);
        return;
      }
      // Under the header or the dock is out of sight too: a card counts as seen by its middle part.
      seen = new IntersectionObserver(
        (entries) => {
          const last = entries.at(-1);
          if (last === undefined) return;
          const top = last.rootBounds?.top ?? 0;
          setAway(
            last.isIntersecting ? null : last.boundingClientRect.top < top ? 'above' : 'below',
          );
        },
        { root, rootMargin: '-64px 0px -120px 0px' },
      );
      seen.observe(next);
    };
    // Only while it waits: a thread that waits writes nothing, so its rows change as it is scrolled.
    const rows = new MutationObserver(look);
    rows.observe(stage, { childList: true, subtree: true });
    look();
    return () => {
      rows.disconnect();
      seen?.disconnect();
      clearTimeout(late);
    };
  }, [within, threadId, waiting, asked]);
  return waiting ? away : null;
}

/** Brings the card that waits to the middle of the view, also one whose row is not on the page. */
export function showCard(within: RefObject<HTMLElement | null>): void {
  const stage = stageOf(within);
  const card = cardOf(stage);
  if (card !== null) {
    card.scrollIntoView({ block: 'center' });
    return;
  }
  const view = stage?.querySelector<HTMLElement>('.th-scroll') ?? null;
  if (view === null) return;
  view.scrollTop = view.scrollHeight;
  // Its rows are drawn with the next frame.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => cardOf(stage)?.scrollIntoView({ block: 'center' })),
  );
}

export interface WaitingChipProps {
  /** The thread's stage, or what holds it: the card that waits is in it. */
  readonly stage: RefObject<HTMLElement | null>;
  readonly threadId: string | null;
  /** The thread waits for the person. */
  readonly waiting: boolean;
}

/**
 * "Waiting for you" above the message box, only while the card that waits is out of sight, with
 * an arrow to where it is: a press brings it back. With the card on screen the card says it.
 */
export function WaitingChip({ stage, threadId, waiting }: WaitingChipProps) {
  const s = useStrings(threadStrings);
  const away = useCardAway(stage, threadId, waiting, true);
  if (away === null) return null;
  return (
    <button
      type="button"
      className="th-waiting"
      data-chip="own"
      data-control="waiting"
      onClick={() => showCard(stage)}
    >
      <Icon name={away === 'above' ? 'arrow-up' : 'arrow-down'} size={14} />
      {s.statusWaiting}
    </button>
  );
}
