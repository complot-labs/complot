import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, AgentPatch } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { makeCore } from './testing';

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

const keep: AgentPatch = {
  name: null,
  role: null,
  color: null,
  faceSeed: null,
  instructions: null,
  providerId: null,
  controls: null,
  browserMode: null,
  tools: null,
  folders: null,
  pinned: null,
};

const texts = (items: readonly Item[]) =>
  items.flatMap((item) => (item.kind === 'text' ? [item.text] : []));
const notices = (items: readonly Item[]) =>
  items.flatMap((item) => (item.kind === 'notice' ? [item.notice] : []));

describe("an agent moved to another tool's model", () => {
  it('goes on there in a new main conversation that opens with the brief of the one before', async () => {
    const test = await makeCore({ standIns: { beta: 'Beta' } });
    cleanup.push(test.dispose);
    const { core, say, items, sessions } = test;
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'Plan the release notes for version two');
    const before = core.require(agent.id).mainThreadId as string;

    const moved = await core.update(agent.id, {
      ...keep,
      providerId: 'beta',
      controls: { model: 'demo-deep' },
    });
    expect(moved.providerId).toBe('beta');
    expect(moved.controls.model).toBe('demo-deep');
    // The new main conversation exists at once, on the new tool and its model; the old one
    // is archived and says where it went on.
    const after = moved.mainThreadId as string;
    expect(after).not.toBe(before);
    expect(sessions.thread({ id: after })).toMatchObject({
      providerId: 'beta',
      controls: { model: 'demo-deep' },
      archivedAt: null,
    });
    expect(sessions.thread({ id: before })?.archivedAt).not.toBeNull();
    expect(notices(items(before)).find((n) => n.code === 'handedOff')).toMatchObject({
      text: 'Continued on Beta in a new conversation',
      subject: { kind: 'thread', id: after },
    });

    // Its next turn starts a session on the new tool, opened with the brief.
    await say(agent.id, 'whoami');
    expect(core.require(agent.id).mainThreadId).toBe(after);
    const told = texts(items(after)).join('\n');
    expect(told).toContain('Until now this conversation ran on Demo');
    expect(told).toContain('Plan the release notes for version two');
    // Its own identity is still there beside the brief.
    expect(told).toContain('You are Planner');
  }, 20_000);

  it('starts plainly on the new tool when nothing was said before', async () => {
    const test = await makeCore({ standIns: { beta: 'Beta' } });
    cleanup.push(test.dispose);
    const { core, say, items } = test;
    const agent = await core.create(draft('Planner'));
    const moved = await core.update(agent.id, { ...keep, providerId: 'beta', controls: {} });
    expect(moved.mainThreadId).toBeNull();
    await say(agent.id, 'whoami');
    const thread = core.require(agent.id).mainThreadId as string;
    expect(texts(items(thread)).join('\n')).not.toContain('Until now this conversation ran on');
  }, 20_000);
});
