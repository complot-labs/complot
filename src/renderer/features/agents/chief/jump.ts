/**
 * Landing on one item of a conversation: a delegation, a question, a
 * proposal, wherever it is in the thread. The timeline draws only the rows
 * near the view, so the view walks toward the item until its row is drawn,
 * then centres it and marks it for a moment. The mark is a still state, set
 * and taken away; nothing here animates.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type Item, requestStands } from '../../../../shared/sessions';
import { clearJump, type Jump, teamStore } from '../team';

/** How long the row it landed on stays marked. */
const MARK_MS = 1800;
/** The walk gives up after this many steps: an item that is not there is not waited for. */
const MOST_STEPS = 120;

const jumpNow = (): Jump | null => teamStore.get().jump;

/**
 * The item a jump lands on: the one it names; an ask's open card, else the request still waiting
 * for the person; or the last words of the turn it names.
 */
function targetOf(jump: Jump, items: readonly Item[]): string | null {
  if (jump.itemId !== null) return jump.itemId;
  if (jump.ask !== undefined) {
    const card = items.find(
      (item) => item.kind === 'notice' && jump.ask != null && item.notice.subject?.id === jump.ask,
    );
    if (card !== undefined) return card.id;
    const waiting = items.findLast(
      (item) => item.kind === 'request' && requestStands(item.request),
    );
    return waiting?.id ?? items.at(-1)?.id ?? null;
  }
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item !== undefined && item.turnId === jump.turnId && item.kind === 'text') return item.id;
  }
  return null;
}

/** The item a drawn row starts with, read from the key the timeline gives it. */
function firstItemOf(row: Element): string | null {
  const key = row.getAttribute('data-key') ?? '';
  const cut = key.indexOf(':');
  return cut < 0 ? null : key.slice(cut + 1);
}

/** Follows the jump the team store holds for this conversation of this agent. */
export function useJump(agentId: string, threadId: string | null, items: readonly Item[]): void {
  const jump = useSyncExternalStore(teamStore.subscribe, jumpNow);
  const latest = useRef(items);
  latest.current = items;
  const ready = items.length > 0;

  useEffect(() => {
    if (jump === null || threadId === null || jump.threadId !== threadId || !ready) return;
    const going = jump;
    let frame = 0;
    let steps = 0;
    let stopped = false;
    let marked: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const land = (row: Element): void => {
      row.scrollIntoView({ block: 'center' });
      row.setAttribute('data-marked', '');
      marked = row;
      // Rows above it may still be measured: once more when they have been.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => row.scrollIntoView({ block: 'center' }));
      });
      timer = setTimeout(() => {
        row.removeAttribute('data-marked');
        marked = null;
      }, MARK_MS);
      clearJump(going.round);
    };

    const again = (): void => {
      if (++steps > MOST_STEPS) clearJump(going.round);
      else frame = requestAnimationFrame(step);
    };

    /** Where the walk stands: the row to land on, or which way the item is. */
    const look = (view: Element): Element | 'earlier' | 'later' | 'unknown' => {
      const list = latest.current;
      const target = targetOf(going, list);
      if (target === null) return 'unknown';
      const order = new Map<string, number>();
      list.forEach((item, index) => {
        order.set(item.id, index);
      });
      const at = order.get(target);
      if (at === undefined) return 'unknown';
      // The drawn rows, each with the place of its first item in the conversation.
      let before: Element | null = null;
      let beforeIndex = -1;
      let lowest = Number.POSITIVE_INFINITY;
      let highest = -1;
      for (const row of view.querySelectorAll('.th-item[data-key]')) {
        const index = order.get(firstItemOf(row) ?? '');
        if (index === undefined) continue;
        lowest = Math.min(lowest, index);
        highest = Math.max(highest, index);
        if (index <= at && index > beforeIndex) {
          before = row;
          beforeIndex = index;
        }
      }
      if (highest < 0) return 'unknown';
      if (at < lowest) return 'earlier';
      if (before !== null && (beforeIndex === at || at <= highest)) return before;
      // Past the last row drawn: further down, or inside that row when there is nothing further.
      const view_ = view as HTMLElement;
      const atEnd = view_.scrollTop + view_.clientHeight >= view_.scrollHeight - 1;
      return atEnd && before !== null ? before : 'later';
    };

    function step(): void {
      if (stopped) return;
      const view = document.querySelector<HTMLElement>(
        `.ag-room[data-agent="${agentId}"] .th-scroll`,
      );
      if (view === null) {
        again();
        return;
      }
      const found = look(view);
      if (found === 'unknown') {
        again();
        return;
      }
      if (found === 'earlier' || found === 'later') {
        const top = view.scrollTop;
        view.scrollTop = top + view.clientHeight * (found === 'earlier' ? -0.9 : 0.9);
        // It did not move: the item is in a page that was not read.
        if (view.scrollTop === top) clearJump(going.round);
        else again();
        return;
      }
      land(found);
    }

    frame = requestAnimationFrame(step);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      marked?.removeAttribute('data-marked');
    };
  }, [jump, agentId, threadId, ready]);
}
