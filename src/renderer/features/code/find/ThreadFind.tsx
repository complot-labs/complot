import './find.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FoundItem } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { FindBar } from '../../dock/parts/FindBar';
import { clearFindMarks, markMatches, timelineOf } from '../../thread/finding';
import { currentItems, loadOlder, useThreadItems } from '../../thread/items';
import { focusComposer } from '../actions';
import { closeFind, type Finding, useFinding } from './store';

/** How long typing rests before the conversation is read again. */
const TYPING_MS = 120;
/** Pages of older messages read, at most, to reach a match. */
const PAGES = 60;

interface Place {
  readonly itemId: string;
  /** Which of the matches in it. */
  readonly nth: number;
}

const placesOf = (found: readonly FoundItem[]): Place[] =>
  found.flatMap((item) =>
    Array.from({ length: item.count }, (_, nth) => ({ itemId: item.itemId, nth })),
  );

/** Ctrl+F in the conversation: a field over its top edge, every match marked, the keys on one. */
export function ThreadFind({ threadId }: { readonly threadId: string }) {
  const finding = useFinding();
  if (finding === null || finding.threadId !== threadId) return null;
  return <Find key={threadId} finding={finding} />;
}

function Find({ finding }: { readonly finding: Finding }) {
  const { threadId, round } = finding;
  const [query, setQuery] = useState(finding.query);
  const [places, setPlaces] = useState<readonly Place[] | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const { items } = useThreadItems(threadId);
  const count = items.length;

  // Asked again while it is open: the new words, or the field once more.
  const asked = useRef(round);
  /** The message to stand on first, until the conversation was read for it. */
  const wanted = useRef(finding.itemId);
  useEffect(() => {
    if (asked.current === round) return;
    asked.current = round;
    wanted.current = finding.itemId;
    setQuery(finding.query);
    field.current?.focus();
    field.current?.select();
  }, [finding, round]);

  const on = at === null ? null : (places?.[at] ?? null);
  const latest = useRef({ query, on, places });
  latest.current = { query, on, places };

  /** Marks what is on the page now; `bring` also moves the view to the match the keys are on. */
  const mark = useCallback(
    (bring: boolean): void => {
      const view = timelineOf(threadId)?.element;
      const now = latest.current;
      if (view === undefined) return;
      if (now.query.trim() === '') {
        clearFindMarks();
        return;
      }
      const range = markMatches(view, now.query.trim(), now.on);
      if (!bring || range === null) return;
      const box = range.getBoundingClientRect();
      const frame = view.getBoundingClientRect();
      const room = frame.height / 5;
      if (box.top < frame.top + room || box.bottom > frame.bottom - room) {
        view.scrollTop += box.top - (frame.top + frame.height / 3);
      }
    },
    [threadId],
  );

  // The conversation is read when the words change, and again when something was added to it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a longer conversation is read again
  useEffect(() => {
    const words = query.trim();
    if (words === '') {
      setPlaces(null);
      setAt(null);
      clearFindMarks();
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      host.call('work.findIn', { threadId, query: words }).then(
        (found) => {
          if (!live) return;
          const next = placesOf(found);
          const before = latest.current;
          setPlaces(next);
          setAt(() => {
            if (next.length === 0) return null;
            const first = wanted.current;
            wanted.current = null;
            const held = first ?? before.on?.itemId ?? null;
            const kept = next.findIndex(
              (place) =>
                place.itemId === held && (first !== null || place.nth === (before.on?.nth ?? 0)),
            );
            if (kept >= 0) return kept;
            // The nearest one from what is in view down; past the last, the last.
            const seq = timelineOf(threadId)?.firstInView() ?? 0;
            const near = found.find((item) => item.seq >= seq)?.itemId;
            const index = next.findIndex((place) => place.itemId === near);
            return index >= 0 ? index : next.length - 1;
          });
        },
        () => undefined,
      );
    }, TYPING_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [threadId, query, count, round]);

  // Going to a match: its row is brought to the page first, older pages read on the way.
  const itemId = on?.itemId ?? null;
  const nth = on?.nth ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nth` moves within one message, and other words change the places
  useEffect(() => {
    if (itemId === null) {
      mark(false);
      return;
    }
    let live = true;
    const go = async (): Promise<void> => {
      for (let page = 0; live && page < PAGES; page++) {
        if (timelineOf(threadId)?.show(itemId) === true) break;
        if (currentItems(threadId).some((item) => item.id === itemId)) {
          // Loaded, and its row is not drawn yet.
          await new Promise((resolve) => setTimeout(resolve, 30));
          continue;
        }
        loadOlder(threadId);
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      // The view moves, then the row's own size settles: the match is looked for once it has.
      for (const wait of [40, 120]) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (live) mark(true);
      }
    };
    void go();
    return () => {
      live = false;
    };
  }, [threadId, itemId, nth, places, mark]);

  // Rows come and go as the conversation scrolls or grows: the marks follow, once a picture.
  useEffect(() => {
    const view = timelineOf(threadId)?.element;
    if (view === undefined) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        mark(false);
      });
    });
    observer.observe(view, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [threadId, mark]);
  useEffect(() => clearFindMarks, []);

  const step = (by: 1 | -1): void => {
    const total = places?.length ?? 0;
    if (total === 0) return;
    setAt((now) => ((now ?? (by === 1 ? -1 : 0)) + by + total) % total);
  };
  const total = places?.length ?? 0;
  return (
    <div className="code-find ui-glass" data-weight="thick">
      <FindBar
        inputRef={field}
        value={query}
        onChange={setQuery}
        onNext={() => step(1)}
        onPrevious={() => step(-1)}
        onClose={() => {
          closeFind();
          focusComposer();
        }}
        count={places === null ? null : { active: at === null ? null : at + 1, total }}
        notFound={places !== null && total === 0}
      />
    </div>
  );
}
