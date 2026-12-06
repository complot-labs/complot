import { describe, expect, it } from 'vitest';
import type { AttentionItem, RoomMessage } from '../../../../shared/agents';
import { waitingNotices } from './settled';

const notice = (id: string, more: Partial<RoomMessage> = {}): RoomMessage => ({
  id,
  roomId: 'r',
  seq: 3,
  kind: 'notice',
  agentId: 'research',
  name: 'Research',
  text: 'Research needs you',
  mentions: [],
  replyTo: null,
  threadId: 'th-room',
  itemId: `${id}-item`,
  turnId: 'turn',
  code: 'request',
  resetsAt: null,
  at: 1_000,
  ...more,
});

const waiting = (more: Partial<AttentionItem> = {}): AttentionItem => ({
  key: 'approval:req',
  kind: 'approval',
  agentId: 'research',
  threadId: 'th-room',
  itemId: 'n1-item',
  subjectId: 'req',
  since: 900,
  text: 'Run the command?',
  ...more,
});

const ids = (set: ReadonlySet<string>): string[] => [...set].sort();

describe("a room's notice about a member's request", () => {
  it('asks while the request it points to still waits for the person', () => {
    const messages = [notice('n1')];
    expect(ids(waitingNotices(messages, [waiting()]))).toEqual(['n1']);
    expect(ids(waitingNotices(messages, [waiting({ kind: 'question' })]))).toEqual(['n1']);
  });

  it('settles once the request is answered: nothing waits there any more', () => {
    const messages = [notice('n1')];
    expect(ids(waitingNotices(messages, []))).toEqual([]);
    // Another request of the same member, in another conversation, is not this one.
    expect(
      ids(waitingNotices(messages, [waiting({ threadId: 'th-main', itemId: 'other' })])),
    ).toEqual([]);
  });

  it('of two requests in one conversation, only the one still waiting asks', () => {
    const messages = [notice('n1'), notice('n2', { at: 2_000 })];
    expect(ids(waitingNotices(messages, [waiting({ itemId: 'n2-item', since: 1_900 })]))).toEqual([
      'n2',
    ]);
  });

  it('follows a question that outlived its call to the notice that announced it', () => {
    // The question waits as a notice of its own in the member's conversation now.
    const open = waiting({ kind: 'question', key: 'question:q', itemId: 'q-notice', since: 950 });
    const messages = [notice('n0', { at: 500 }), notice('n1'), notice('n2', { at: 2_000 })];
    expect(ids(waitingNotices(messages, [open]))).toEqual(['n1']);
    expect(ids(waitingNotices(messages, [{ ...open, threadId: 'th-main' }]))).toEqual([]);
  });

  it('follows a page the member asked the person to take, until it is taken or let go', () => {
    const asked = (id: string, at: number, agentId = 'research') =>
      notice(id, { itemId: null, turnId: null, at, agentId });
    const takeOver = waiting({
      key: 'takeOver:tab',
      kind: 'takeOver',
      threadId: null,
      itemId: null,
      subjectId: 'tab',
      since: 1_990,
    });
    const messages = [asked('t1', 1_000), asked('t2', 2_000), asked('w1', 2_000, 'writer')];
    expect(ids(waitingNotices(messages, [takeOver]))).toEqual(['t2']);
    expect(ids(waitingNotices(messages, []))).toEqual([]);
  });

  it('is only ever about a request', () => {
    const messages = [
      notice('n1', { code: 'failed' }),
      notice('n2', { kind: 'message', code: null }),
    ];
    expect(ids(waitingNotices(messages, [waiting(), waiting({ itemId: 'n2-item' })]))).toEqual([]);
  });
});
