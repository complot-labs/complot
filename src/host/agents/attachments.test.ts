import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft } from '../../shared/agents';
import type { Attachment } from '../../shared/sessions';
import { makeCore, until } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const draft: AgentDraft = {
  name: 'Planner',
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
};

describe('a message to an agent with what the person attached', () => {
  it('reaches the conversation with its pictures and files, as a Code thread gets them', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const { core, items, nextTurn } = test;
    const agent = await core.create(draft);
    const picture = join(test.harness.dir, 'shot.png');
    const notes = join(test.harness.dir, 'notes.txt');
    writeFileSync(picture, Buffer.from('89504e470d0a1a0a', 'hex'));
    writeFileSync(notes, 'kiwi');
    const attached: Attachment[] = [
      { kind: 'image', path: picture, name: 'shot.png' },
      { kind: 'file', path: notes, name: 'notes.txt' },
    ];
    const thread = (await core.newConversation(agent.id, null, true)).thread.id;
    const ended = nextTurn(thread);
    const sent = await core.send(agent.id, thread, 'What is in these?', 'queue', attached);
    await ended;
    expect(sent.threadId).toBe(thread);
    const said = items(thread).find((item) => item.kind === 'user');
    expect(said).toMatchObject({ text: 'What is in these?', attachments: attached });
  });

  it('in a room: kept with the message, and each member it wakes gets the pictures', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const { core, items } = test;
    const writer = await core.create({ ...draft, name: 'Writer' });
    const scout = await core.create({ ...draft, name: 'Scout' });
    const room = core.createRoom({
      name: 'Launch',
      memberIds: [writer.id, scout.id],
      hostId: null,
    });
    const picture = join(test.harness.dir, 'shot.png');
    writeFileSync(picture, Buffer.from('89504e470d0a1a0a', 'hex'));
    const attached: Attachment[] = [{ kind: 'image', path: picture, name: 'shot.png' }];
    // A picture alone is a message too.
    const posted = await core.postToRoom(room.id, '', ['everyone'], null, attached);
    expect(posted.woken).toBe(2);
    expect(posted.message).toMatchObject({ text: '', attachments: attached });
    const messages = () => core.roomMessages(room.id, 100, null).messages;
    await until(() => messages().length >= 3 && !core.roomBusy(room.id));
    // Read back from the store, as the room draws it after a restart.
    expect(messages()[0]).toMatchObject({ agentId: null, attachments: attached });
    const answers = messages().filter((m) => m.agentId !== null);
    expect(answers).toHaveLength(2);
    for (const answer of answers) {
      expect(answer.attachments).toBeUndefined();
      const said = items(answer.threadId as string).find((item) => item.kind === 'user');
      expect(said).toMatchObject({ attachments: attached });
    }
    // Without anything attached, the room still wants words.
    await expect(core.postToRoom(room.id, ' ', [], null)).rejects.toThrow('The message is empty');
  }, 30_000);

  it('sends none when none were given', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const { core, items, say } = test;
    const agent = await core.create(draft);
    await say(agent.id, 'Plan the week');
    const thread = core.require(agent.id).mainThreadId as string;
    expect(items(thread).find((item) => item.kind === 'user')).toMatchObject({ attachments: [] });
  });
});
