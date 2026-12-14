/**
 * The floating exchange of the large view: a message sent from the field
 * under the page and the agent's answer to it, read from the conversation.
 * One exchange at a time; it steps back by itself a while after the answer
 * ended. The page is never moved for it: it floats over the page's foot.
 */
import type { Item, TurnSummary } from '../../../../shared/sessions';
import { speaksAside } from '../reading/fold';

/** How long a finished answer stays whole over the page before it steps back to one line. */
export const STEP_BACK_MS = 8000;
/** The pointer left the answer brought back by hovering its line: it steps back after this. */
export const HOVER_GRACE_MS = 1200;

/** A message sent from the field under the page. */
export interface Sent {
  readonly text: string;
  /** When it was sent (epoch ms), by this window's clock: its answer is read from about then. */
  readonly at: number;
}

/**
 * How far the moment its message is written in the conversation may read before the moment it
 * was sent. The two are taken in different processes, whose clocks need not agree to the
 * millisecond (on Windows one may step by 15.6 ms): read strictly, an answer is sometimes never
 * found, and the card stays empty under its message.
 */
export const CLOCK_SLACK_MS = 1000;

export interface Answer {
  /** Its message is in the conversation (not queued, not on its way). */
  readonly started: boolean;
  /** That message's id in the conversation, once it is there: where the answer is read whole. */
  readonly sentId: string | null;
  /** The answer's words so far, each block of text apart by an empty line. */
  readonly words: string;
  /** How the turn ended, once it has. */
  readonly ended: TurnSummary['status'] | null;
  readonly endedAt: number | null;
  /** What the turn made besides words: shown as a mark, never at full size. */
  readonly media: { readonly pictures: number; readonly files: number };
}

/**
 * The answer to `sent`: what follows its own message in the conversation, up to
 * the next message. An earlier turn still writing when it was sent is not it. The latest
 * message with its words is its own (the same words sent twice in a row: the second).
 * Read as the conversation reads it: the turn's last words, and the words before
 * them that tell something; an aside said between steps ("Done.") is not the
 * answer, and while the turn runs no short word of it is yet (see `withAsides`).
 */
export function answerOf(items: readonly Item[], sent: Sent): Answer {
  let from = -1;
  for (let at = items.length - 1; at >= 0; at--) {
    const item = items[at];
    if (item === undefined || item.at < sent.at - CLOCK_SLACK_MS) break;
    if (item.kind === 'user' && item.text.trim() === sent.text.trim()) {
      from = at;
      break;
    }
  }
  const texts: string[] = [];
  let closed = false;
  let ended: Answer['ended'] = null;
  let endedAt: number | null = null;
  let pictures = 0;
  let files = 0;
  if (from >= 0) {
    for (let at = from + 1; at < items.length; at++) {
      const item = items[at];
      if (item === undefined) break;
      // The next message closes this exchange: what came before it was all of its answer.
      if (item.kind === 'user') {
        closed = true;
        break;
      }
      if (item.kind === 'text' && item.text.trim() !== '') texts.push(item.text.trim());
      if (item.kind === 'turnEnd') {
        ended = item.summary.status;
        endedAt = item.at;
        for (const one of item.summary.media ?? []) {
          if (one.kind === 'image') pictures += 1;
          else files += 1;
        }
        break;
      }
    }
  }
  const sentItem = from >= 0 ? items[from] : undefined;
  const last = texts.length - 1;
  const done = closed || ended !== null;
  const words = texts.filter((text, at) => (done && at === last) || !speaksAside(text));
  return {
    started: from >= 0,
    sentId: sentItem?.id ?? null,
    words: words.join('\n\n'),
    ended,
    endedAt,
    media: { pictures, files },
  };
}

/** The fewest and the most lines of an answer the exchange shows over the page. */
export const ANSWER_LINES = { min: 2, max: 4 } as const;

/**
 * How many lines of the answer the exchange shows over a page box `height` tall: as many as
 * leave the page at least two thirds of its height, `chrome` being the rest of what the band
 * takes (the message sent, the card's padding, its gaps), never fewer than two, never more than
 * four. Decided by the room alone, so the band takes its height once, at the send.
 */
export function answerLines(height: number, chrome: number, line: number): number {
  if (!(height > 0) || !(line > 0)) return ANSWER_LINES.min;
  const fits = Math.floor((height / 3 - chrome) / line);
  return Math.min(ANSWER_LINES.max, Math.max(ANSWER_LINES.min, fits));
}

/** A heading, list or quote mark at the start of a line. */
const LINE_MARK = /^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/;

/** A fence that opens or closes a block of code. */
const FENCE = /^\s*(?:```|~~~)/;

/**
 * The answer as plain words, line by line: it is read over a page, not as a
 * document. Code is left out (`cut`): it is read in the conversation.
 */
export function plainAnswer(text: string): { readonly text: string; readonly cut: boolean } {
  const lines: string[] = [];
  let code = false;
  let cut = false;
  for (const raw of text.split('\n')) {
    if (FENCE.test(raw)) {
      code = !code;
      cut = true;
      continue;
    }
    if (code) continue;
    const line = raw.replace(LINE_MARK, '').replace(/[*_`]/g, '').trim();
    if (line !== '') lines.push(line);
  }
  return { text: lines.join('\n'), cut };
}
