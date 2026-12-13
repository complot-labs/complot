import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, RoomMessage } from '../../shared/agents';
import { makeCore, until } from './testing';

/** The queue inside a room: each member answers in its own conversation for the room. */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const draft = (name: string): AgentDraft => ({
  name,
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
});

describe('the queue in a room', () => {
  it('answers a second message after the first, in order', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const { core } = test;
    const writer = await core.create(draft('Writer'));
    const scout = await core.create(draft('Scout'));
    const room = core.createRoom({ name: 'Pair', memberIds: [writer.id, scout.id], hostId: null });
    const messages = () => core.roomMessages(room.id, 100, null).messages as RoomMessage[];
    const first = await core.postToRoom(room.id, 'hello one', [writer.id], null);
    const second = await core.postToRoom(room.id, 'hello two', [writer.id], null);
    await until(() => !core.roomBusy(room.id) && messages().length >= 4, 20_000);
    const answers = messages().filter((m) => m.agentId === writer.id && m.kind === 'message');
    expect(answers.map((m) => m.replyTo)).toEqual([first.message.id, second.message.id]);
  }, 30_000);

  it('after Stop, a message still waiting for that member is not left hanging', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const { core, sessions } = test;
    const writer = await core.create(draft('Writer'));
    const scout = await core.create(draft('Scout'));
    const room = core.createRoom({ name: 'Pair', memberIds: [writer.id, scout.id], hostId: null });
    const messages = () => core.roomMessages(room.id, 100, null).messages as RoomMessage[];
    await core.postToRoom(room.id, 'slow', [writer.id], null);
    await until(() => core.status.get(writer.id)?.state === 'working');
    await core.postToRoom(room.id, 'hello two', [writer.id], null);
    const threadId = core.status.get(writer.id)?.threadId as string;
    await until(() => (sessions.thread({ id: threadId })?.queued.length ?? 0) === 1);
    await sessions.interrupt({ threadId });
    // The room is not left busy behind a message nobody can see or send.
    await until(() => !core.roomBusy(room.id), 10_000);
    const notices = messages().filter((m) => m.kind === 'notice');
    expect(notices.map((m) => [m.code, m.text])).toEqual([['stopped', 'Writer stopped.']]);
    expect(sessions.thread({ id: threadId })?.queued).toEqual([]);
  }, 30_000);
});
