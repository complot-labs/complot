import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, AgentPatch } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { makeCore, until } from './testing';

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
const lines = (items: readonly Item[]) =>
  items.flatMap((item) =>
    item.kind === 'notice' && item.notice.code === 'continuedOn' ? [item.notice.text] : [],
  );

describe('an agent whose tool or model changes', () => {
  it('goes on in the same conversation on the new tool, which hears it whole', async () => {
    const test = await makeCore({ standIns: { beta: 'Beta' } });
    cleanup.push(test.dispose);
    const { core, say, items, sessions } = test;
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'Plan the release notes for version two');
    await say(agent.id, 'Add a line about the new export');
    const thread = core.require(agent.id).mainThreadId as string;
    const before = items(thread).map((item) => item.id);

    const moved = await core.update(agent.id, {
      ...keep,
      providerId: 'beta',
      controls: { model: 'demo-deep' },
    });
    expect(moved.providerId).toBe('beta');
    // The same thread, on the new tool and its model; nothing archived, nothing left out.
    expect(moved.mainThreadId).toBe(thread);
    expect(sessions.thread({ id: thread })).toMatchObject({
      providerId: 'beta',
      controls: { model: 'demo-deep' },
      archivedAt: null,
    });
    expect(
      sessions.threads({ scope: { kind: 'agent', agentId: agent.id }, archived: true }),
    ).toHaveLength(0);
    const after = items(thread).map((item) => item.id);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(lines(items(thread))).toEqual(['Now on Beta · Demo Deep']);

    // Its next message opens Beta's session with the conversation so far in front of it.
    await say(agent.id, 'whoami');
    expect(core.require(agent.id).mainThreadId).toBe(thread);
    const told = texts(items(thread)).at(-1) ?? '';
    expect(told).toContain('Until now it ran on Demo');
    expect(told).toContain('Plan the release notes for version two');
    expect(told).toContain('Add a line about the new export');
    expect(told).toContain('do not redo it');
    // Its own identity is still there beside it.
    expect(told).toContain('You are Planner');

    // Once heard, never again: the session goes on by itself.
    await say(agent.id, 'whoami');
    const next = texts(items(thread)).at(-1) ?? '';
    expect(next).not.toContain('Until now it ran on');
  }, 20_000);

  it('keeps the tool’s own session for another model of the same tool', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const { core, say, items, sessions, harness } = test;
    const sessionOf = (id: string) =>
      (
        harness.db
          .prepare('SELECT provider_session_id AS id FROM sessions_threads WHERE id = ?')
          .get(id) as { id: string | null } | undefined
      )?.id ?? null;
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'Plan the release notes for version two');
    const thread = core.require(agent.id).mainThreadId as string;
    const session = sessionOf(thread);
    expect(session).toBeTruthy();

    const moved = await core.update(agent.id, { ...keep, controls: { model: 'demo-deep' } });
    expect(moved.mainThreadId).toBe(thread);
    expect(lines(items(thread))).toEqual(['Now on Demo · Demo Deep']);
    await say(agent.id, 'whoami');
    expect(sessionOf(thread)).toBe(session);
    expect(sessions.thread({ id: thread })?.controls).toMatchObject({ model: 'demo-deep' });
    expect(texts(items(thread)).at(-1)).not.toContain('Until now it ran on');
  }, 20_000);

  it('lets a running turn finish and moves with the next message', async () => {
    const test = await makeCore({ standIns: { beta: 'Beta' } });
    cleanup.push(test.dispose);
    const { core, say, items, sessions, nextTurn } = test;
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'Plan the release notes for version two');
    const thread = core.require(agent.id).mainThreadId as string;

    const ended = nextTurn(thread);
    await core.send(agent.id, thread, 'slow', 'queue');
    await until(() => sessions.thread({ id: thread })?.state === 'running');
    await core.update(agent.id, { ...keep, providerId: 'beta', controls: {} });
    // The screen says when the change applies; the turn goes on where it began.
    expect(lines(items(thread))).toEqual(['From the next message: Beta · Demo Swift']);
    expect(sessions.thread({ id: thread })?.providerId).toBe('demo');
    expect((await ended).status).toBe('completed');
    expect(sessions.thread({ id: thread })?.providerId).toBe('beta');

    await say(agent.id, 'whoami');
    const told = texts(items(thread)).at(-1) ?? '';
    expect(told).toContain('Until now it ran on Demo');
    expect(told).toContain('Plan the release notes for version two');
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
    expect(texts(items(thread)).join('\n')).not.toContain('Until now it ran on');
  }, 20_000);
});
