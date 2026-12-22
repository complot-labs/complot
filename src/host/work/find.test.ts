import { describe, expect, it } from 'vitest';
import type { Item, Thread } from '../../shared/sessions';
import { around, findInThread, findWords, likePattern } from './find';

const said = (id: string, seq: number, kind: 'user' | 'text', text: string): Item =>
  kind === 'user'
    ? { id, seq, turnId: 't', at: seq, kind, text, attachments: [] }
    : { id, seq, turnId: 't', at: seq, kind, text, streaming: false };
const thread = (id: string): Thread => ({ id }) as Thread;

describe('words in conversations', () => {
  it('asks the database for a pattern that misses nothing', () => {
    // Letters that may carry an accent match any letter; its own wildcards are taken as written.
    expect(likePattern('100%_Log')).toBe('%100\\%\\_l_g%');
    expect(likePattern('say "hi"')).toBe('%s__ %h_%%');
  });

  it('says the line around the first match, on whole words', () => {
    const text = `${'before '.repeat(20)}the login redirect is wrong ${'after '.repeat(40)}`;
    const line = around(text, ['LOGIN', 'redirect']);
    expect(line?.match).toBe('login redirect');
    expect(line?.before.startsWith('… before')).toBe(true);
    expect((line?.before.length ?? 0) + (line?.after.length ?? 0)).toBeLessThan(140);
    expect(around(text, ['login', 'missing'])).toBeNull();
    // Both are there, apart: the first of them is the place.
    expect(around('a wrong thing in the login', ['login', 'wrong'])?.match).toBe('login');
  });

  it('gives one place per conversation, the latest message that holds every word', async () => {
    const items: Record<string, Item[]> = {
      one: [
        said('b', 4, 'text', 'The **cart** total is wrong'),
        said('a', 1, 'user', 'cart total'),
      ],
      two: [said('c', 1, 'user', 'nothing here')],
      three: [
        { ...said('d', 2, 'user', 'cart total'), origin: { kind: 'greeting' } } as Item,
        said('e', 1, 'text', 'total of the cart'),
      ],
    };
    const found = await findWords(
      {
        threads: () => ['one', 'two', 'three'].map(thread),
        items: (id) => items[id] ?? [],
        over: () => false,
      },
      'cart total',
    );
    expect(found.map(({ threadId, itemId, by, match }) => [threadId, itemId, by, match])).toEqual([
      ['one', 'b', 'agent', 'cart total'],
      ['three', 'e', 'agent', 'cart'],
    ]);
  });

  it('stops for a later search', async () => {
    let asked = 0;
    await findWords(
      {
        threads: () => Array.from({ length: 50 }, (_, at) => thread(`t${at}`)),
        items: () => {
          asked += 1;
          return [];
        },
        over: () => asked >= 8,
      },
      'word',
    );
    expect(asked).toBeLessThan(13);
  });

  it('counts every place of one conversation, in order', () => {
    expect(
      findInThread(
        [said('b', 3, 'text', 'Cart, `cart` and\ncart'), said('a', 1, 'user', 'the cart')],
        ' cart ',
      ),
    ).toEqual([
      { itemId: 'a', seq: 1, count: 1 },
      { itemId: 'b', seq: 3, count: 3 },
    ]);
  });
});
