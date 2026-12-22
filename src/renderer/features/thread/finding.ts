/**
 * Finding words in a conversation that is on screen: where a timeline can be asked to go, and
 * the marks drawn over the words it shows. The page's own text is never changed: the matches are
 * ranges the style sheet paints (`::highlight()` in thread.css), so nothing is laid out again.
 */
import { matchesIn } from '../../../shared/find';

export interface TimelineHandle {
  /** The conversation's scrolling element. */
  readonly element: HTMLElement;
  /** Brings a message or an answer into view. False when it is not among the loaded items. */
  show(itemId: string): boolean;
  /** `seq` of the first message or answer in view; null when none is. */
  firstInView(): number | null;
}

const timelines = new Map<string, TimelineHandle>();

export function registerTimeline(threadId: string, handle: TimelineHandle): () => void {
  timelines.set(threadId, handle);
  return () => {
    if (timelines.get(threadId) === handle) timelines.delete(threadId);
  };
}

/** The timeline that draws a conversation now; null while none does. */
export const timelineOf = (threadId: string): TimelineHandle | null =>
  timelines.get(threadId) ?? null;

/** The names the matches are painted under. */
export const FIND_MARK = 'thread-find';
export const FIND_MARK_ON = 'thread-find-on';

/** What a match never runs across. */
const BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote, .th-user-text';
/** Words of the conversation: never those of a button or a label beside them. */
const WORDS = '.th-prose, .th-user-text';

/** The places of `query` in one row of the conversation, in reading order. */
export function rangesIn(row: Element, query: string): Range[] {
  const ranges: Range[] = [];
  for (const words of row.querySelectorAll(WORDS)) {
    const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT, (node) =>
      node.parentElement?.closest('button, .sr-only') == null
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
    );
    const nodes: { readonly node: Text; readonly start: number }[] = [];
    let text = '';
    let block: Element | null = null;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const inside = node.parentElement?.closest(BLOCK) ?? null;
      if (inside !== block) text += '\n';
      block = inside;
      nodes.push({ node: node as Text, start: text.length });
      text += (node as Text).data;
    }
    const placeOf = (at: number, end: boolean): readonly [Text, number] | null => {
      for (const { node, start } of nodes) {
        const length = node.data.length;
        if (end ? at > start && at <= start + length : at >= start && at < start + length) {
          return [node, at - start];
        }
      }
      return null;
    };
    for (const match of matchesIn(text, query)) {
      const from = placeOf(match.start, false);
      const to = placeOf(match.end, true);
      if (from === null || to === null) continue;
      const range = document.createRange();
      range.setStart(...from);
      range.setEnd(...to);
      ranges.push(range);
    }
  }
  return ranges;
}

export function clearFindMarks(): void {
  CSS.highlights.delete(FIND_MARK);
  CSS.highlights.delete(FIND_MARK_ON);
}

/** The element that draws a message or an answer, while it is on the page. */
export function rowOf(view: Element, itemId: string): HTMLElement | null {
  const id = CSS.escape(itemId);
  return view.querySelector<HTMLElement>(
    `.th-item[data-key="user:${id}"], .th-item[data-key="text:${id}"]`,
  );
}

/**
 * Marks every match on the page, and the one the keys are on apart. Returns that one's range:
 * null while its row is not drawn (or a part of it is folded).
 */
export function markMatches(
  view: Element,
  query: string,
  on: { readonly itemId: string; readonly nth: number } | null,
): Range | null {
  const all = new Highlight();
  const active = on === null ? null : rowOf(view, on.itemId);
  let found: Range | null = null;
  for (const row of view.querySelectorAll(
    '.th-item[data-kind="user"], .th-item[data-kind="text"]',
  )) {
    const ranges = rangesIn(row, query);
    for (const range of ranges) all.add(range);
    // Marks of the writing itself (a link's address) may be counted and not drawn: the last
    // match of the row then stands for the ones past it.
    if (row === active && on !== null) found = ranges[on.nth] ?? ranges.at(-1) ?? null;
  }
  if (found !== null) all.delete(found);
  CSS.highlights.set(FIND_MARK, all);
  if (found === null) CSS.highlights.delete(FIND_MARK_ON);
  else CSS.highlights.set(FIND_MARK_ON, new Highlight(found));
  return found;
}
