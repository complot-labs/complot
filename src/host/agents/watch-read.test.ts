import { describe, expect, it } from 'vitest';
import { parseWatchTarget, parseWatchTest } from '../../shared/watch-kinds';
import { changeForModel } from './watch-framing';
import { datePassed, lifeForModel, parseWatchLife, untilInstant } from './watch-life';
import { changeLine, firstNumber, holds, judge, reading, tidy } from './watch-read';
import { movedToSignIn } from './watch-readers';
import { feedItems, htmlText, jsonAt, readAddressBody, WatchLookError } from './watch-sources';
import { readsOnly, watchLifeOf } from './watch-tools';

const text = (value: string) => reading(value);
const list = (...ids: string[]) =>
  reading(
    ids.map((id) => `{"id":"${id}"}`).join('\n'),
    ids.map((id) => ({ id, data: `{"id":"${id}"}` })),
  );
/** A table: rows with ids whose points change. */
const table = (...rows: [string, number][]) => {
  const items = rows.map(([id, points]) => ({ id, data: `{"id":"${id}","points":${points}}` }));
  return reading(items.map((item) => item.data).join('\n'), items);
};

describe('what a look read', () => {
  it('is tidy text: lines trimmed, blank lines gone', () => {
    expect(tidy('  Home  2 \n\n\t Away\u00a0 1  \r\n')).toBe('Home 2\nAway 1');
  });

  it('reads the first number the way a page writes it', () => {
    expect(firstNumber('Score 2 – 1')).toBe(2);
    expect(firstNumber('Price: 1,234.50 USD')).toBe(1234.5);
    expect(firstNumber('Precio: 1.234,50 €')).toBe(1234.5);
    expect(firstNumber('12,50 €')).toBe(12.5);
    expect(firstNumber('-3.5 %')).toBe(-3.5);
    expect(firstNumber('1 234 567 visits')).toBe(1234567);
    expect(firstNumber('no number')).toBeNull();
  });

  it('says a list item that changed in words: what it is, then what changed', () => {
    const row = (points: number, extra = '') =>
      `{"id":"rovers","team":"Rovers","points":${points},"homeWins":4${extra}}`;
    const rows = (line: string) => ({ text: line, ids: ['rovers'] });
    expect(changeLine(rows(row(29)), rows(row(32)))).toBe('Rovers · points 29 → 32');
    // An item cut short by the reading's bounds still reads as words.
    const long = `,"note":"${'a'.repeat(80)}"`;
    expect(changeLine(rows(row(29, long)), rows(row(32, long)))).toBe('Rovers · points 29 → 32');
    // An item that came or went: what it says, with its numbers named.
    expect(changeLine(text(''), text(row(27)))).toBe('→ Rovers · points 27 · home wins 4');
    expect(changeLine(text(row(27)), text(''))).toBe('Rovers · points 27 · home wins 4 →');
  });

  it('says the change in one line, before → after', () => {
    expect(
      changeLine(text('Hapoel 0 – 0 Lions\nMinute 12'), text('Hapoel 1 – 0 Lions\nMinute 12')),
    ).toBe('Hapoel 0 – 0 Lions → Hapoel 1 – 0 Lions');
    expect(changeLine(text('Open'), text('Open\nSold out soon'))).toBe('→ Sold out soon');
    expect(changeLine(text('In stock\nShips today'), text('In stock'))).toBe('Ships today →');
    expect(changeLine(list('a'), list('a', 'b'))).toBeNull();
  });
});

describe('what wakes the agent', () => {
  it('any change, by default; the same text again is no change', () => {
    const before = text('1 – 0');
    expect(judge({ kind: 'changes' }, before, before, text('1 – 0'), true).fires).toBe(false);
    expect(judge({ kind: 'changes' }, before, before, text('2 – 0'), true)).toMatchObject({
      fires: true,
      changed: true,
    });
    // Back to what was told: nothing to tell.
    expect(judge({ kind: 'changes' }, before, text('2 – 0'), text('1 – 0'), true)).toMatchObject({
      fires: false,
      changed: true,
    });
  });

  it('a list that gains an item; one that only loses one does not, for gains', () => {
    const before = list('a', 'b');
    expect(judge({ kind: 'gains' }, before, before, list('a', 'b', 'c'), true)).toMatchObject({
      fires: true,
      added: ['c'],
    });
    expect(judge({ kind: 'gains' }, before, before, list('a'), true).fires).toBe(false);
    expect(judge({ kind: 'changes' }, before, before, list('a'), true)).toMatchObject({
      fires: true,
      removed: ['b'],
    });
  });

  it('a list whose items keep their ids but change what they say: a change, not a gain', () => {
    const before = table(['harbor', 31], ['rovers', 29]);
    const after = table(['rovers', 32], ['harbor', 31]);
    expect(judge({ kind: 'changes' }, before, before, after, true)).toMatchObject({
      fires: true,
      changed: true,
      added: [],
      removed: [],
    });
    expect(judge({ kind: 'gains' }, before, before, after, true).fires).toBe(false);
    // The same table again is nothing new.
    expect(judge({ kind: 'changes' }, before, before, before, true).fires).toBe(false);
    // The log says an edited row in words, never as the item's JSON.
    expect(changeLine(before, after)).toBe('rovers · points 29 → 32');
    const told = changeForModel({
      name: 'League table',
      kind: 'app',
      where: 'Airtable get_standings',
      test: { kind: 'changes' },
      before,
      after,
      line: changeLine(before, after),
      added: [],
      removed: 0,
      instruction: 'Tell me when the table moves',
      life: 'It lasts until you stop it.',
    });
    expect(told).not.toContain('0 new, 0 gone');
    expect(told).toContain(
      'Before:\n> {"id":"rovers","points":29}\nNow:\n> {"id":"rovers","points":32}',
    );
    expect(told).not.toContain('"harbor"');
  });

  it('words that appear fire once, and again only after they were gone', () => {
    const test = parseWatchTest({ kind: 'appears', text: 'goal' });
    const start = text('Kick-off');
    const first = judge(test, start, start, text('GOAL! 1 – 0'), true);
    expect(first).toMatchObject({ fires: true, armed: false });
    const still = judge(test, start, text('GOAL! 1 – 0'), text('Goal for Lions'), first.armed);
    expect(still.fires).toBe(false);
    const gone = judge(test, start, text('Goal for Lions'), text('Half time'), still.armed);
    expect(gone).toMatchObject({ fires: false, armed: true });
    expect(judge(test, start, text('Half time'), text('Another goal'), gone.armed).fires).toBe(
      true,
    );
  });

  it('a number that passes a value', () => {
    const above = parseWatchTest({ kind: 'above', value: 100 });
    expect(holds(above, text('Price 99.90'))).toBe(false);
    expect(holds(above, text('Price 100.10'))).toBe(true);
    const below = parseWatchTest({ kind: 'below', value: '20' });
    expect(holds(below, text('19 seats left'))).toBe(true);
    expect(() => parseWatchTest({ kind: 'above', value: 'many' })).toThrow();
    expect(() => parseWatchTest({ kind: 'appears', text: '' })).toThrow();
    expect(() => parseWatchTest({ kind: 'sometimes' })).toThrow();
  });
});

describe('an address', () => {
  const answer = (body: string, contentType: string | null = null, status = 200) => ({
    status,
    url: 'https://feed.test/x',
    contentType,
    body,
  });

  it('reads a JSON value at a path, as lines', () => {
    const body = JSON.stringify({ match: { home: 'Lions', score: [1, 0], minute: 63 } });
    expect(readAddressBody(answer(body, 'application/json'), 'match.score').text).toBe(
      '[0]: 1\n[1]: 0',
    );
    expect(readAddressBody(answer(body, 'application/json'), 'match.minute').text).toBe('63');
    expect(jsonAt({ a: [{ b: 2 }] }, 'a[0].b')).toBe(2);
    expect(() => readAddressBody(answer(body, 'application/json'), 'match.away')).toThrow(
      WatchLookError,
    );
  });

  it('reads a JSON list as items with their ids', () => {
    const body = JSON.stringify({
      items: [
        { id: 7, title: 'Seven' },
        { id: 8, title: 'Eight' },
      ],
    });
    const read = readAddressBody(answer(body), 'items');
    expect(read.ids).toEqual(['7', '8']);
    expect(read.text).toContain('title: Seven');
  });

  it('reads a feed’s entries, and a page’s text without its scripts', () => {
    const atom = `<?xml version="1.0"?><feed><entry><id>tag:1</id><title>First &amp; best</title></entry><entry><id>tag:2</id><title><![CDATA[Second]]></title></entry></feed>`;
    expect(feedItems(atom)?.map((item) => item.id)).toEqual(['tag:1', 'tag:2']);
    const read = readAddressBody(answer(atom, 'application/atom+xml'), null);
    expect(read.ids).toEqual(['tag:1', 'tag:2']);
    expect(read.text).toBe('First & best\nSecond');
    const html =
      '<html><body><script>var x = 1;</script><h1>Board</h1><p>Lions <b>2</b></p><style>p{}</style></body></html>';
    expect(htmlText(html)).toBe('Board\nLions 2');
    expect(readAddressBody(answer(html, 'text/html'), 'lions').text).toBe('Lions 2');
  });

  it('says why it could not read: signed out, blocked, gone, or only unreachable for now', () => {
    const reason = (status: number) => {
      try {
        readAddressBody(answer('', null, status), null);
        return null;
      } catch (error) {
        return (error as WatchLookError).reason;
      }
    };
    expect(reason(401)).toBe('signedOut');
    expect(reason(403)).toBe('blocked');
    expect(reason(404)).toBe('gone');
    expect(reason(503)).toBe('unreachable');
    expect(reason(429)).toBe('unreachable');
    expect(movedToSignIn('https://site.test/board', 'https://site.test/login?next=/board')).toBe(
      true,
    );
    expect(movedToSignIn('https://site.test/board', 'https://site.test/board/')).toBe(false);
  });
});

describe('what a watch takes', () => {
  it('checks a target that crossed a boundary', () => {
    expect(
      parseWatchTarget({ kind: 'address', url: 'https://feed.test/a', part: ' items ' }),
    ).toEqual({
      kind: 'address',
      url: 'https://feed.test/a',
      part: 'items',
    });
    expect(parseWatchTarget({ kind: 'app', tool: null })).toEqual({
      kind: 'app',
      tool: null,
      args: null,
    });
    expect(() => parseWatchTarget({ kind: 'address', url: 'file:///c:/x' })).toThrow();
    expect(() => parseWatchTarget({ kind: 'page', url: 'nope' })).toThrow();
  });

  it('a life: once, always, until a date or until something is true', () => {
    expect(watchLifeOf({ lasts: 'once' })).toEqual({ kind: 'once' });
    expect(watchLifeOf({ lasts: 'until_date', end_date: '2026-12-20' })).toEqual({
      kind: 'until',
      at: '2026-12-20T23:59',
    });
    // A day and an hour as people write them, with a space: the same moment.
    expect(watchLifeOf({ lasts: 'until_date', end_date: '2027-05-30 18:00' })).toEqual({
      kind: 'until',
      at: '2027-05-30T18:00',
    });
    expect(() => watchLifeOf({ lasts: 'until_date' })).toThrow();
    expect(() => watchLifeOf({})).toThrow();
    expect(parseWatchLife({ kind: 'once' })).toEqual({ kind: 'once' });
    expect(parseWatchLife(null)).toBeNull();
    const at = untilInstant('2026-12-20T18:30');
    expect(new Date(at).getHours()).toBe(18);
    expect(datePassed({ kind: 'until', at: '2026-12-20T18:30' }, at + 1)).toBe(true);
    expect(datePassed({ kind: 'until', at: '2026-12-20T18:30' }, at - 60_000)).toBe(false);
    const told = lifeForModel('the final', { kind: 'when', condition: 'the match ends' }, at);
    expect(told).toContain('It exists because: the final.');
    expect(told).toContain('until the match ends');
    expect(told).toContain('stop_watch');
  });

  it('calls only tools that read', () => {
    expect(readsOnly({ name: 'get_score', annotations: undefined })).toBe(true);
    expect(readsOnly({ name: 'list_orders' })).toBe(true);
    expect(readsOnly({ name: 'send_mail' })).toBe(false);
    expect(readsOnly({ name: 'get_and_delete', annotations: undefined })).toBe(false);
    expect(readsOnly({ name: 'scores', annotations: { readOnlyHint: true } })).toBe(true);
    expect(readsOnly({ name: 'get_x', annotations: { readOnlyHint: false } })).toBe(false);
  });
});

describe('a reason said after a middle dot', () => {
  it('loses one final period and keeps an ellipsis', async () => {
    const { noFinalPeriod } = await import('./watch-duties');
    expect(noFinalPeriod('The match ended.')).toBe('The match ended');
    expect(noFinalPeriod(' You said to stop. ')).toBe('You said to stop');
    expect(noFinalPeriod('Still going...')).toBe('Still going...');
    expect(noFinalPeriod('Two. Sentences.')).toBe('Two. Sentences');
  });
});

describe('the parts an address offers the form', () => {
  const answer = (body: string, contentType = 'application/json') => ({
    status: 200,
    url: 'https://score.test/live.json',
    contentType,
    body,
  });

  it('offers everything first, then each value of a JSON answer with what it is now', async () => {
    const { addressParts } = await import('./watch-sources');
    const parts = addressParts(
      answer(
        JSON.stringify({
          match: { home: 'Harbor City', away: 'Rovers', score: '1 – 0', clock: 25 },
          goals: [{ id: 1, minute: 12 }],
        }),
      ),
    );
    expect(parts[0]).toMatchObject({ part: null });
    expect(parts.slice(1)).toEqual([
      { part: 'match.home', label: 'match › home', now: 'Harbor City' },
      { part: 'match.away', label: 'match › away', now: 'Rovers' },
      { part: 'match.score', label: 'match › score', now: '1 – 0' },
      { part: 'match.clock', label: 'match › clock', now: '25' },
      { part: 'goals', label: 'goals', now: '1 item' },
    ]);
    // Each part offered reads as the watch would read it.
    expect(
      readAddressBody(answer(JSON.stringify({ match: { score: '1 – 0' } })), 'match.score').text,
    ).toBe('1 – 0');
  });

  it('offers the lines of a page, and only everything for a feed', async () => {
    const { addressParts } = await import('./watch-sources');
    const page = addressParts(
      answer(
        '<html><body><h1>Harbor City v Rovers</h1><p>Score 1 – 0</p></body></html>',
        'text/html',
      ),
    );
    expect(page.map((p) => p.part)).toEqual([null, 'Harbor City v Rovers', 'Score 1 – 0']);
    const feed = addressParts(
      answer(
        '<rss><channel><item><title>Goal</title><guid>1</guid></item></channel></rss>',
        'application/rss+xml',
      ),
    );
    expect(feed.map((p) => p.part)).toEqual([null]);
  });

  it('says why when the address answers with an error', async () => {
    const { addressParts } = await import('./watch-sources');
    expect(() => addressParts({ ...answer('{}'), status: 404 })).toThrow();
  });
});
