/**
 * The messages the app writes to a thread's agent for the person, and what the thread reads back
 * from them. The tool gets the text as it is, all of it. In the conversation such a message is not
 * the person's own words, so it stands as one line that says what was sent and opens to the text.
 *
 * The words (`./strings`) are the one source of the format: the reader matches them in every
 * language. Anything that does not match to its last line is what a person wrote, and is drawn so.
 */
import { fenceFor } from '../checks-message/message';
import { LANGUAGES } from '../i18n';
import { type AppMessageWords, appMessageStrings } from './strings';

export { type AppMessageWords, appMessageStrings };

/** What is open on a pull request, as the message carries it. */
export interface PullAsk {
  readonly number: number;
  readonly url: string;
  /** The base it conflicts with; null when it does not. */
  readonly conflicts: string | null;
  readonly checks: readonly {
    readonly name: string;
    readonly url: string | null;
    /** The end of its log, or what the service says of it; '' for none. */
    readonly log: string;
  }[];
  readonly reviews: readonly { readonly author: string; readonly body: string }[];
  readonly threads: readonly {
    readonly author: string;
    /** `src/cart.ts:12`. */
    readonly where: string;
    readonly body: string;
  }[];
  readonly comments: readonly { readonly author: string; readonly body: string }[];
}

/** What other people wrote is quoted: it is never the person's own word. */
const quoted = (text: string): string =>
  text
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

/** The message for everything open on a pull request, each thing with who said it and where. */
export function writePullAsk(ask: PullAsk, words: AppMessageWords): string {
  const items: { readonly head: string; readonly body: string }[] = [];
  if (ask.conflicts !== null) items.push({ head: words.conflicts(ask.conflicts), body: '' });
  for (const check of ask.checks) {
    const head = words.check(oneLine(check.name));
    const log = check.log.trim();
    const fence = fenceFor(log);
    items.push({
      head: check.url === null ? head : `${head}: ${check.url}`,
      body: log === '' ? '' : `${fence}\n${log}\n${fence}`,
    });
  }
  const said = (head: string, body: string): void => {
    items.push({ head, body: body.trim() === '' ? '' : quoted(body) });
  };
  for (const review of ask.reviews) said(words.review(oneLine(review.author)), review.body);
  for (const thread of ask.threads) {
    said(words.thread(oneLine(thread.author), oneLine(thread.where)), thread.body);
  }
  for (const comment of ask.comments) said(words.comment(oneLine(comment.author)), comment.body);
  return [
    words.intro(String(ask.number), ask.url),
    ...items.map(({ head, body }, index) =>
      [items.length === 1 ? head : `${index + 1}. ${head}`, body]
        .filter((part) => part !== '')
        .join('\n'),
    ),
    words.end,
  ].join('\n\n');
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ reading

/** What such a message says, for the line that stands in the conversation. */
export type AppMessage =
  | {
      readonly kind: 'pull';
      readonly number: string;
      readonly conflicts: string | null;
      /** The names of the checks that failed. */
      readonly checks: readonly string[];
      readonly reviews: number;
      readonly comments: number;
    }
  | { readonly kind: 'resolve' }
  | { readonly kind: 'finish'; readonly operation: string | null }
  | { readonly kind: 'sync'; readonly upstream: string }
  | { readonly kind: 'mergeBase'; readonly base: string };

/** Stand-ins handed to the words to learn their shape; nothing a message holds looks like them. */
const MARKS = ['⟦a⟧', '⟦b⟧'] as const;
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Match = (line: string) => readonly string[] | null;

/** Reads what `write` wrote: its values by their place among its arguments. */
function matcher(write: (a: string, b: string) => string): Match {
  const written = write(...MARKS);
  const places: number[] = [];
  let source = '';
  for (const part of written.split(/(⟦[ab]⟧)/)) {
    const place = (MARKS as readonly string[]).indexOf(part);
    if (place < 0) source += escapeRegExp(part);
    else if (places.includes(place)) source += `\\${places.indexOf(place) + 1}`;
    else {
      places.push(place);
      source += '(.+?)';
    }
  }
  const pattern = new RegExp(`^${source}$`);
  return (line) => {
    const found = pattern.exec(line);
    if (found === null) return null;
    const values: string[] = [];
    places.forEach((place, index) => {
      values[place] = found[index + 1] ?? '';
    });
    return values;
  };
}

interface Reader {
  readonly words: AppMessageWords;
  readonly intro: Match;
  readonly conflicts: Match;
  readonly check: Match;
  readonly checkAt: Match;
  readonly review: Match;
  readonly thread: Match;
  readonly comment: Match;
  readonly resolveIn: Match;
  readonly finish: Match;
  readonly sync: Match;
  readonly mergeBase: Match;
}

let readers: Reader[] | null = null;

function readersOf(): Reader[] {
  readers ??= LANGUAGES.map((language) => {
    const words = appMessageStrings[language];
    return {
      words,
      intro: matcher(words.intro),
      conflicts: matcher((a) => words.conflicts(a)),
      check: matcher((a) => words.check(a)),
      checkAt: matcher((a, b) => `${words.check(a)}: ${b}`),
      review: matcher((a) => words.review(a)),
      thread: matcher(words.thread),
      comment: matcher((a) => words.comment(a)),
      resolveIn: matcher((a) => words.resolveIn(a)),
      finish: matcher((a) => words.finish(a)),
      sync: matcher(words.sync),
      mergeBase: matcher(words.mergeBase),
    };
  });
  return readers;
}

function readPull(lines: readonly string[], reader: Reader): AppMessage | null {
  const intro = reader.intro(lines[0] ?? '');
  if (intro === null) return null;
  const end = lines.findLastIndex((line) => line.trim() !== '');
  if (end < 1 || lines[end] !== reader.words.end) return null;
  let conflicts: string | null = null;
  const checks: string[] = [];
  let reviews = 0;
  let comments = 0;
  for (let at = 1; at < end; at++) {
    const line = lines[at] as string;
    if (line === '' || line.startsWith('>')) continue;
    if (/^`{3,}$/.test(line)) {
      const close = lines.indexOf(line, at + 1);
      if (close < 0 || close > end) return null;
      at = close;
      continue;
    }
    const head = line.replace(/^\d+\. /, '');
    const conflict = reader.conflicts(head);
    const check = reader.checkAt(head) ?? reader.check(head);
    if (conflict !== null) conflicts = conflict[0] ?? null;
    else if (check !== null) checks.push(check[0] ?? '');
    else if (reader.review(head) !== null) reviews++;
    else if (reader.comment(head) !== null || reader.thread(head) !== null) comments++;
    // A line nobody here writes: someone changed the message, and it is theirs now.
    else return null;
  }
  return { kind: 'pull', number: intro[0] ?? '', conflicts, checks, reviews, comments };
}

function readFolder(text: string, { words, ...reader }: Reader): AppMessage | null {
  if (text === words.resolve || reader.resolveIn(text) !== null) return { kind: 'resolve' };
  if (text === words.finishLeft) return { kind: 'finish', operation: null };
  const finish = reader.finish(text);
  if (finish !== null) return { kind: 'finish', operation: finish[0] ?? null };
  const sync = reader.sync(text);
  if (sync !== null) return { kind: 'sync', upstream: sync[1] ?? '' };
  const merge = reader.mergeBase(text);
  return merge === null ? null : { kind: 'mergeBase', base: merge[0] ?? '' };
}

/** What a message of the app's says, in whichever language it was written; null for any other text. */
export function readAppMessage(text: string): AppMessage | null {
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  for (const reader of readersOf()) {
    const said = lines.length === 1 ? readFolder(lines[0] ?? '', reader) : readPull(lines, reader);
    if (said !== null) return said;
  }
  return null;
}
