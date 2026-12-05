/**
 * What woke a member in a room, read back from the turn it was handed: the
 * room so far (quoted as data), then the message itself, then a line of
 * instructions. Its own conversation shows the message; the rest is for the
 * agent. Anything that does not have that shape is left as it is.
 */
export interface Woke {
  /** The room's name, as the turn names it. */
  readonly room: string;
  /** The member that mentioned it; `null` when the person wrote. */
  readonly from: string | null;
  readonly text: string;
}

const HEAD = /^Room "(.*)"\. Members: /;
const PERSON = 'The person wrote to the room:';
const MENTION = /^(.*) mentioned you in the room:$/;
const TAIL = 'Your final message in this turn';
const QUOTE = /^> ?/;

export function wokeIn(text: string): Woke | null {
  const lines = text.split(/\r?\n/);
  const head = HEAD.exec(lines[0] ?? '');
  if (head === null) return null;
  // The room so far is quoted, every line of it: the first line that is not a quote ends it.
  let at = 2;
  while (at < lines.length && (lines[at] ?? '').startsWith('>')) at += 1;
  if (lines[at] !== '') return null;
  const marker = lines[at + 1] ?? '';
  let end = lines.length - 1;
  while (end > at + 1 && !(lines[end] ?? '').startsWith(TAIL)) end -= 1;
  if (end <= at + 1) return null;
  const body = lines.slice(at + 2, lines[end - 1] === '' ? end - 1 : end);
  const room = head[1] ?? '';
  if (marker === PERSON) return { room, from: null, text: body.join('\n').trim() };
  const mention = MENTION.exec(marker);
  if (mention === null) return null;
  return {
    room,
    from: mention[1] ?? '',
    text: body
      .map((line) => line.replace(QUOTE, ''))
      .join('\n')
      .trim(),
  };
}
