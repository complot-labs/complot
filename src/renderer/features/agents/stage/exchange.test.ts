import { describe, expect, it } from 'vitest';
import type { Item, MediaRef, TurnSummary } from '../../../../shared/sessions';
import { answerOf, plainAnswer, STEP_BACK_MS } from './exchange';

let seq = 0;
const base = (at: number) => ({ id: `i${++seq}`, seq, turnId: 't', at });
const user = (text: string, at: number): Item => ({
  ...base(at),
  kind: 'user',
  text,
  attachments: [],
});
const text = (words: string, at: number, streaming = false): Item => ({
  ...base(at),
  kind: 'text',
  text: words,
  streaming,
});
const media = (kind: MediaRef['kind'], name: string): MediaRef => ({
  kind,
  path: `C:/out/${name}`,
  name,
  bytes: 10,
  origin: 'made',
});
const end = (at: number, patch: Partial<TurnSummary> = {}): Item => ({
  ...base(at),
  kind: 'turnEnd',
  summary: {
    status: 'completed',
    durationMs: 1000,
    model: null,
    filesChanged: 0,
    added: 0,
    removed: 0,
    error: null,
    ...patch,
  },
});

describe('what the floating exchange reads of the conversation', () => {
  const sent = { text: 'Find the ferry times', at: 1000 };

  it('has not started while its message is not in the conversation (queued, or on its way)', () => {
    const answer = answerOf([user('Earlier', 10), text('An earlier answer.', 20)], sent);
    expect(answer.started).toBe(false);
    expect(answer.words).toBe('');
  });

  it('takes the answer that follows its own message, never an earlier turn still arriving', () => {
    const items = [
      user('Earlier', 10),
      // The earlier turn was still writing when the message was sent: not this answer.
      text('The earlier answer goes on.', 1500),
      user('Find the ferry times', 1600),
      text('The first ferry leaves at 7.', 1700, true),
    ];
    const answer = answerOf(items, sent);
    expect(answer.started).toBe(true);
    expect(answer.words).toBe('The first ferry leaves at 7.');
    expect(answer.ended).toBeNull();
  });

  it('joins the words of the answer and knows when the turn ended, and how', () => {
    const items = [
      user('Find the ferry times', 1100),
      text('The first ferry leaves at 7.', 1200),
      text('The last one at 22.', 1300),
      end(1400),
    ];
    const answer = answerOf(items, sent);
    expect(answer.words).toBe('The first ferry leaves at 7.\n\nThe last one at 22.');
    expect(answer.ended).toBe('completed');
    expect(answer.endedAt).toBe(1400);
    expect(
      answerOf([user('Find the ferry times', 1100), end(1400, { status: 'failed' })], sent),
    ).toMatchObject({ words: '', ended: 'failed' });
  });

  it('stops at the next message: a later send is another exchange', () => {
    const items = [
      user('Find the ferry times', 1100),
      text('The first ferry leaves at 7.', 1200),
      user('And on Sunday?', 1300),
      text('On Sunday at 9.', 1400),
    ];
    expect(answerOf(items, sent).words).toBe('The first ferry leaves at 7.');
  });

  it('counts the pictures and files the answer made: a mark, never the pictures themselves', () => {
    const items = [
      user('Find the ferry times', 1100),
      text('Here they are.', 1200),
      end(1300, {
        media: [media('image', 'a.png'), media('image', 'b.png'), media('file', 'times.csv')],
      }),
    ];
    expect(answerOf(items, sent).media).toEqual({ pictures: 2, files: 1 });
    expect(answerOf([user('Find the ferry times', 1100)], sent).media).toEqual({
      pictures: 0,
      files: 0,
    });
  });

  it('matches its own message by its words, not by a message sent at the same moment', () => {
    const items = [user('Something else', 1100), text('Not this.', 1150)];
    expect(answerOf(items, sent).started).toBe(false);
  });
});

describe('the answer as plain words', () => {
  it('drops the marks of headings, lists, quotes and emphasis, and keeps the lines', () => {
    expect(plainAnswer('## Times\n- **7:00** first\n> `22:00` last')).toEqual({
      text: 'Times\n7:00 first\n22:00 last',
      cut: false,
    });
  });

  it('keeps no empty runs of lines', () => {
    expect(plainAnswer('One.\n\n\n\nTwo.\n').text).toBe('One.\nTwo.');
  });

  it('leaves code out, and says that something was left out', () => {
    expect(plainAnswer('Here it is.\n\n```ts\nconst a = 1;\n```\n\nThat is all.')).toEqual({
      text: 'Here it is.\nThat is all.',
      cut: true,
    });
    // A block still arriving, its fence not closed yet.
    expect(plainAnswer('Here it is.\n```ts\nconst a')).toEqual({ text: 'Here it is.', cut: true });
  });
});

describe('stepping back', () => {
  it('waits long enough to read a short answer', () => {
    expect(STEP_BACK_MS).toBeGreaterThanOrEqual(6000);
    expect(STEP_BACK_MS).toBeLessThanOrEqual(12000);
  });
});
