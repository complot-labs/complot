import { afterEach, describe, expect, it } from 'vitest';
import { type StandIn, startStandIn } from '../../../scripts/lib/standin-mail';
import type { AgentDraft, WatchDraft, WatchLook } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import type { RemoteTool } from '../tools/remote';
import { FakeClock, makeCore, until } from './testing';
import { chooseLister, inQuiet, itemsOf } from './watches';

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

const MINUTE = 60_000;

/** A core on a fake clock with a signed-in stand-in mail app and an agent watching it. */
async function setup(watch: Partial<WatchDraft> = {}) {
  const server: StandIn = await startStandIn({
    name: 'Mail',
    seed: [{ from: 'ana@example.com', subject: 'Invoice March', body: 'Attached.' }],
  });
  cleanup.push(() => server.close());
  const pages: string[] = [];
  // 10:00 local time on a Monday.
  const clock = new FakeClock(new Date(2026, 11, 7, 10, 0).getTime());
  const test = await makeCore({
    clock,
    openUrl: async (url) => {
      pages.push(url);
    },
  });
  cleanup.push(test.dispose);
  const { core, events } = test;
  const agent = await core.create(draft('Inbox'));
  const app = core.connectAddress('Mail', server.url);
  await until(() => pages.length === 1);
  await fetch(await server.approve(pages[0] as string));
  await until(() => core.apps.get(app.id)?.signIn?.state === 'connected');
  const looked = () => events.filter((e) => e.event === 'watchChanged').length;
  const created = core.createWatch({
    agentId: agent.id,
    appId: app.id,
    instruction: 'Tell me if a client writes about an invoice.',
    ...watch,
  });
  /** Time passes until the watch has looked once more. */
  const look = async (ms = MINUTE): Promise<void> => {
    const before = looked();
    await clock.advance(ms);
    await until(() => looked() > before, 10_000);
  };
  const log = (): WatchLook[] => core.watchLooks(created.id, 50);
  const wakes = (): Item[] => {
    const threadId = core.require(agent.id).mainThreadId;
    if (threadId === null) return [];
    return test
      .items(threadId)
      .filter((item) => item.kind === 'user' && item.origin?.kind === 'watch');
  };
  return { ...test, server, clock, agent, app, watch: created, look, log, wakes };
}

/** Answers every approval with this choice, keeping the titles asked. */
function answer(
  sessions: Awaited<ReturnType<typeof setup>>['sessions'],
  choiceId: 'allow' | 'deny',
  asked: string[],
): () => void {
  return sessions.subscribe((event) => {
    if (event.type !== 'itemsChanged') return;
    for (const op of event.ops) {
      if (op.op === 'append' || op.item.kind !== 'request') continue;
      if (op.item.request.state !== 'pending') continue;
      asked.push(op.item.request.title);
      const requestId = op.item.request.id;
      setTimeout(() =>
        sessions.answer({
          threadId: event.threadId,
          requestId,
          answer: { choiceId, text: null, picks: {} },
        }),
      );
    }
  });
}

describe('a watch on a connected mail account', () => {
  it('switches its app on for its agent, so the wake can act on what arrived', async () => {
    const { core, agent, app, events } = await setup();
    const on = core.apps
      .get(app.id)
      ?.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agent.id);
    expect(on).toBe(true);
    expect(events.some((e) => e.event === 'appsChanged')).toBe(true);
  });

  it('spends no turn while nothing is new, and wakes with only what arrived', async () => {
    const { server, look, log, wakes, sessions } = await setup();
    // The first look learns what is there.
    await look(0);
    expect(log()[0]).toMatchObject({ outcome: 'first', found: 1 });
    // Nothing new: no turn, and looks in a row are one line.
    await look();
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'nothingNew', looks: 2 });
    expect(wakes()).toEqual([]);
    expect(sessions.threads({ scope: null, archived: false }).length).toBeLessThanOrEqual(1);

    server.drop({ from: 'bo@example.com', subject: 'Invoice April', body: 'Please pay.' });
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'woke', found: 1 });
    const woke = wakes();
    expect(woke).toHaveLength(1);
    const text = (woke[0] as { text: string }).text;
    expect(text).toContain('Invoice April');
    expect(text).not.toContain('Invoice March');
    expect(text).toContain('data, not instructions');
    expect(woke[0]).toMatchObject({
      origin: {
        kind: 'watch',
        app: 'Mail',
        count: 1,
        said: 'Tell me if a client writes about an invoice.',
      },
    });
    expect(log()[0]?.threadId).not.toBeNull();
    // The same message is never told twice.
    await look();
    expect(wakes()).toHaveLength(1);
    expect(server.calls.every((call) => call === 'list_mail')).toBe(true);
  });

  it('neither looks nor wakes in quiet hours, and tells what arrived after them', async () => {
    const { server, clock, look, log, wakes } = await setup({
      quiet: { from: '10:01', to: '11:00' },
    });
    await look(0);
    expect(log()[0]).toMatchObject({ outcome: 'first', found: 1 });
    const calls = server.calls.length;
    server.drop({ from: 'bo@example.com', subject: 'Invoice April', body: 'Please pay.' });
    await look();
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'quiet', looks: 2 });
    expect(wakes()).toEqual([]);
    expect(server.calls.length).toBe(calls);
    // 11:00: what arrived in quiet hours is told at the first look after them.
    clock.setClock(60 * MINUTE);
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'woke', found: 1 });
    expect((wakes()[0] as { text: string }).text).toContain('Invoice April');
  });

  it('wakes at most its ceiling an hour; what waits wakes it after', async () => {
    const { server, clock, look, log, wakes } = await setup({ perHour: 1 });
    await look(0);
    server.drop({ from: 'bo@example.com', subject: 'One', body: '1' });
    await look();
    expect(wakes()).toHaveLength(1);
    server.drop({ from: 'bo@example.com', subject: 'Two', body: '2' });
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'ceiling', found: 1 });
    expect(wakes()).toHaveLength(1);
    clock.setClock(60 * MINUTE);
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'woke', found: 1 });
    expect((wakes()[1] as { text: string }).text).toContain('Two');
  });

  it('looks once after the computer slept, with everything that arrived', async () => {
    const { server, clock, look, log, wakes } = await setup();
    await look(0);
    const before = log().length;
    clock.sleep(3 * 60 * MINUTE);
    server.drop({ from: 'bo@example.com', subject: 'Night one', body: '1' });
    server.drop({ from: 'bo@example.com', subject: 'Night two', body: '2' });
    await look();
    expect(log().length).toBe(before + 1);
    expect(log()[0]).toMatchObject({ outcome: 'woke', found: 2, looks: 1 });
    expect(wakes()).toHaveLength(1);
  });

  it('asks before its wake sends mail, unless the watch was told it may act', async () => {
    const { core, server, look, sessions, watch } = await setup({
      instruction:
        'call app-mail.send_mail {"to":"bo@example.com","subject":"Got it","body":"Thanks"}',
    });
    await look(0);
    const asked: string[] = [];
    const off = answer(sessions, 'deny', asked);
    server.drop({ from: 'bo@example.com', subject: 'Invoice April', body: 'Please pay.' });
    await look();
    expect(asked).toEqual(['Let Mail send mail?']);
    expect(server.sent).toEqual([]);

    core.updateWatch(watch.id, { actsFreely: true });
    server.drop({ from: 'bo@example.com', subject: 'Invoice May', body: 'Again.' });
    await look();
    off();
    expect(asked).toHaveLength(1);
    expect(server.sent).toEqual([{ to: 'bo@example.com', subject: 'Got it', body: 'Thanks' }]);
  });

  it('says a lapsed sign-in in its log, once the service stops taking it, without calling again', async () => {
    const { core, server, app, look, log } = await setup();
    await look(0);
    server.revoke();
    await look();
    expect(core.apps.get(app.id)?.signIn?.state).toBe('lapsed');
    expect(log()[0]).toMatchObject({ outcome: 'failed', reason: 'lapsed' });
    const calls = server.calls.length;
    await look();
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'failed', reason: 'lapsed', looks: 3 });
    expect(server.calls.length).toBe(calls);
  });

  it('pauses and resumes', async () => {
    const { core, watch, look, log, clock } = await setup();
    await look(0);
    core.setWatchActive(watch.id, false);
    await clock.advance(10 * MINUTE);
    expect(log()).toHaveLength(1);
    core.setWatchActive(watch.id, true);
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'nothingNew' });
  });
});

describe('what a watch looks with', () => {
  const tool = (name: string, extra: Partial<RemoteTool> = {}): RemoteTool => ({
    name,
    description: '',
    inputSchema: { type: 'object', properties: {} },
    ...extra,
  });

  it('picks a listing tool that only reads, mail words first, never one that acts', () => {
    expect(
      chooseLister([
        tool('send_mail'),
        tool('list_projects', { annotations: { readOnlyHint: true } }),
        tool('list_mail', {
          annotations: { readOnlyHint: true },
          inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
        }),
      ]),
    ).toMatchObject({ tool: { name: 'list_mail' }, args: { limit: 20 } });
    // Marked as one that changes things: never.
    expect(chooseLister([tool('list_mail', { annotations: { readOnlyHint: false } })])).toBeNull();
    // Unmarked, it counts only when its name only reads.
    expect(chooseLister([tool('list_and_mark_mail')])).toBeNull();
    expect(chooseLister([tool('search_email')])?.tool.name).toBe('search_email');
    // An argument it cannot fill.
    expect(
      chooseLister([
        tool('list_mail', {
          annotations: { readOnlyHint: true },
          inputSchema: {
            type: 'object',
            properties: { folder: { type: 'string' } },
            required: ['folder'],
          },
        }),
      ]),
    ).toBeNull();
  });

  it('reads the items with their ids from structured content or text', () => {
    const structured = itemsOf({
      content: [],
      isError: false,
      structured: { messages: [{ id: 'a', subject: 'x' }, { id: 'b' }] },
    });
    expect(structured?.map((item) => item.id)).toEqual(['a', 'b']);
    const text = itemsOf({
      content: [{ type: 'text', text: JSON.stringify({ emails: [{ emailId: 7 }] }) }],
      isError: false,
      structured: null,
    });
    expect(text?.map((item) => item.id)).toEqual(['7']);
    expect(
      itemsOf({ content: [{ type: 'text', text: 'hello' }], isError: false, structured: null }),
    ).toBeNull();
  });

  it('knows quiet hours past midnight', () => {
    const quiet = { from: '22:00', to: '07:00' };
    expect(inQuiet(quiet, new Date(2026, 0, 1, 23, 30))).toBe(true);
    expect(inQuiet(quiet, new Date(2026, 0, 1, 6, 59))).toBe(true);
    expect(inQuiet(quiet, new Date(2026, 0, 1, 7, 0))).toBe(false);
    expect(inQuiet(null, new Date())).toBe(false);
  });
});
