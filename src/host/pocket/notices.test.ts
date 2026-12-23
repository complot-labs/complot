import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyKind, NotifyRequest } from '../../shared/notify';
import type { PocketNotice, PocketPhoneKind } from '../../shared/pocket';
import { type Listener, Notices, topicOf } from './notices';
import type { PushMessage, Sent } from './push';

const MINUTE = 60_000;
let sent: { to: string; notice: PocketNotice; message: PushMessage }[] = [];
let here = false;
let attendedAt: number | null = null;
let waits = true;
let phones: Listener[] = [];
let gone: string[] = [];
let answer: Sent = 'sent';
let notices: Notices;

const phone = (keyHash: string, kind: PocketPhoneKind = 'iphone'): Listener => ({
  keyHash,
  phoneId: `phone-${keyHash}`,
  kind,
});
const raised = (kind: NotifyKind, threadId = 't1'): NotifyRequest => ({
  kind,
  title: 'The secret plan',
  body: 'run rm -rf /',
  target: { kind: 'thread', threadId },
});
const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000_000 });
  sent = [];
  here = false;
  attendedAt = null;
  waits = true;
  phones = [phone('a')];
  gone = [];
  answer = 'sent';
  notices = new Notices({
    listeners: () => phones,
    here: () => here,
    attendedAt: () => attendedAt,
    waits: () => waits,
    words: async ({ kind }) => ({ title: 'Claude Code · shop', body: kind }),
    write: (_to, notice) => JSON.stringify(notice),
    send: async (to, message) => {
      sent.push({ to: to.keyHash, notice: JSON.parse(message.plain) as PocketNotice, message });
      return answer;
    },
    gone: (to) => gone.push(to.keyHash),
  });
});
afterEach(() => {
  notices.stop();
  vi.useRealTimers();
});

describe('what reaches the phone', () => {
  it('says who and what kind, never what a conversation holds', async () => {
    notices.raise(raised('needsYou'));
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.notice).toEqual({
      tag: 'thread:t1',
      title: 'Claude Code · shop',
      body: 'needsYou',
      target: { kind: 'thread', threadId: 't1' },
      over: false,
    });
    expect(sent[0]?.message.plain).not.toMatch(/secret|rm -rf/);
    expect(sent[0]?.message).toMatchObject({ urgent: true, topic: topicOf('thread:t1') });
    expect(topicOf('thread:t1')).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('waits while the person is at the window, and goes when they left with it still waiting', async () => {
    attendedAt = Date.now();
    notices.raise(raised('needsYou'));
    notices.raise(raised('done', 't2'));
    await settle(2 * MINUTE);
    expect(sent).toEqual([]);
    await settle(2 * MINUTE);
    // The turn that ended before their eyes was seen; the question still stands.
    expect(sent.map(({ notice }) => notice.tag)).toEqual(['thread:t1']);
  });

  it('does not go when it was answered meanwhile, or they never left', async () => {
    attendedAt = Date.now();
    notices.raise(raised('needsYou'));
    notices.settled(new Set());
    attendedAt = null;
    await settle(5 * MINUTE);
    expect(sent).toEqual([]);
    attendedAt = Date.now();
    notices.raise(raised('needsYou'));
    for (let minute = 0; minute < 10; minute++) {
      attendedAt = Date.now();
      await settle(MINUTE);
    }
    expect(sent).toEqual([]);
  });

  it('is not sent to a phone whose page is open, but to one just put away', async () => {
    here = true;
    notices.raise(raised('done'));
    await settle(MINUTE);
    expect(sent).toEqual([]);
    notices.raise(raised('done', 't3'));
    await settle(5000);
    here = false;
    await settle(MINUTE);
    expect(sent.map(({ notice }) => notice.tag)).toEqual(['thread:t3']);
  });

  it('is taken down on Android when it was answered at the computer, a few times a day', async () => {
    phones = [phone('a'), phone('b', 'android')];
    for (let at = 0; at < 7; at++) {
      notices.raise(raised('needsYou', `t${at}`));
      await settle(MINUTE);
      notices.settled(new Set());
      await settle(MINUTE);
    }
    const taken = sent.filter(({ notice }) => notice.over);
    // An iPhone ends a page's notifications for messages that show nothing: it gets none.
    expect(taken.map(({ to }) => to)).toEqual(['b', 'b', 'b', 'b', 'b']);
    expect(taken[0]?.notice).toMatchObject({ tag: 'thread:t0', title: '', target: null });
    // What still waits stays.
    sent = [];
    notices.raise(raised('needsYou', 'x'));
    await settle();
    notices.settled(new Set(['thread:x']));
    await settle();
    expect(sent.some(({ notice }) => notice.over)).toBe(false);
  });

  it('is said once, and no more to a page that is gone', async () => {
    notices.raise(raised('needsYou'));
    notices.raise(raised('needsYou'));
    await settle(1000);
    expect(sent).toHaveLength(1);
    answer = 'gone';
    notices.raise(raised('failed'));
    await settle();
    expect(gone).toEqual(['a']);
  });
});
