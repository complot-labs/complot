import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft } from '../../shared/agents';
import type { Attachment } from '../../shared/sessions';
import { makeCore } from './testing';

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
