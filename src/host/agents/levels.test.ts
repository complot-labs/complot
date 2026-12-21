import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type StandIn, startStandIn } from '../../../scripts/lib/standin-mail';
import type { Agent, AgentDraft, AgentPatch } from '../../shared/agents';
import type { BrowserService } from '../browser/service';
import type { ToolsetDefinition } from '../tools/types';
import { makeCore, results, until } from './testing';

/**
 * The level the person chose rules every ask of the app. The tool's own mode
 * that asks nothing (the demo's "Never ask", marked `unrestricted`) is the top
 * level by itself; the app's own `free` is the same top for any tool. Under it
 * nothing of the app asks: sites, actions as the person, apps that send,
 * routines, new agents. Money keeps its own choice. The careful levels ask as
 * they did.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const draft = (name: string, extra: Partial<AgentDraft> = {}): AgentDraft => ({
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
  ...extra,
});

const patch = (extra: Partial<AgentPatch>): AgentPatch => ({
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
  ...extra,
});

/** A browser that is there: enough for an agent to be granted its browser tools. */
const browser: BrowserService = {
  available: true,
  tabs: () => [],
  subscribe: () => () => undefined,
  close: async () => undefined,
  closeProfile: async () => undefined,
  tab: () => null,
  openHeld: async () => {
    throw new Error('not in this test');
  },
  handBack: () => undefined,
  fetchIn: async () => {
    throw new Error('not in this test');
  },
  clearSite: async () => undefined,
  setSignedIn: () => () => undefined,
  allowSite: async () => undefined,
  forgetAllowed: () => undefined,
};

/** The browser toolset reduced to one tool that says what its grant was given. */
const grantedOptions: ToolsetDefinition<unknown> = {
  id: 'browser',
  parseOptions: (raw) => raw,
  tools: [
    {
      name: 'options',
      description: 'Says what this grant of the browser was given.',
      inputSchema: { type: 'object', properties: {} },
      run: async (_input, context) => JSON.stringify(context.options),
    },
  ],
};

async function setup() {
  const test = await makeCore({ browser });
  const off = test.hub.register(grantedOptions);
  cleanup.push(async () => {
    off();
    await test.dispose();
  });
  /** Every approval the app raised, answered with Allow so the work goes on. */
  const asked: string[] = [];
  const stop = test.sessions.subscribe((event) => {
    if (event.type !== 'itemsChanged') return;
    for (const op of event.ops) {
      if (op.op === 'append' || op.item.kind !== 'request') continue;
      if (op.item.request.state !== 'pending' || op.item.request.type !== 'approval') continue;
      asked.push(op.item.request.title);
      const requestId = op.item.request.id;
      setTimeout(() =>
        test.sessions.answer({
          threadId: event.threadId,
          requestId,
          answer: { choiceId: 'allow', text: null, picks: {} },
        }),
      );
    }
  });
  cleanup.push(async () => stop());
  /** What the browser grant of the agent's conversation says, read by the agent's own call. */
  const browserOf = async (agent: Agent): Promise<Record<string, unknown>> => {
    await test.say(agent.id, 'call complot-browser.options {}');
    const threadId = test.core.require(agent.id).mainThreadId as string;
    const said = results(test.items(threadId)).at(-1) ?? '';
    return JSON.parse(said.slice(said.indexOf('{')));
  };
  return { ...test, asked, browserOf };
}

async function mail(): Promise<StandIn> {
  const server = await startStandIn({
    name: 'Mail',
    seed: [{ from: 'ana@example.com', subject: 'Invoice March', body: 'Attached.' }],
  });
  cleanup.push(() => server.close());
  return server;
}

describe('the browser follows the level', () => {
  it('asks nothing under the tool’s own top mode, with no second control to set', async () => {
    const { core, browserOf } = await setup();
    const lifted = await core.create(draft('Lifted', { controls: { access: 'never-ask' } }));
    // Its own level stays what the person chose: the tool's mode lifts it, nothing is rewritten.
    expect(lifted.browserMode).toBe('guided');
    expect(await browserOf(lifted)).toMatchObject({
      mode: 'free',
      asksNothing: true,
      spending: 'ask',
    });
  });

  it('asks nothing under the app’s own top level, for a tool at its careful mode', async () => {
    const { core, browserOf } = await setup();
    const chosen = await core.create(draft('Chosen', { browserMode: 'free' }));
    expect(await browserOf(chosen)).toMatchObject({ mode: 'free', asksNothing: true });
  });

  it('keeps the careful levels as they were', async () => {
    const { core, browserOf } = await setup();
    for (const [mode, access] of [
      ['ask', 'ask'],
      ['guided', 'ask'],
      ['guided', 'edits'],
      ['ask', 'edits'],
    ] as const) {
      const agent = await core.create(
        draft(`At ${mode} ${access}`, { browserMode: mode, controls: { access } }),
      );
      expect(await browserOf(agent)).toMatchObject({ mode, asksNothing: false, spending: 'ask' });
    }
  });

  it('moves with the tool’s mode when the person changes it, from the next message', async () => {
    const { core, browserOf } = await setup();
    const agent = await core.create(draft('Mover'));
    expect(await browserOf(agent)).toMatchObject({ mode: 'guided', asksNothing: false });
    await core.update(agent.id, patch({ controls: { access: 'never-ask' } }));
    expect(await browserOf(agent)).toMatchObject({ mode: 'free', asksNothing: true });
    await core.update(agent.id, patch({ controls: { access: 'ask' } }));
    expect(await browserOf(agent)).toMatchObject({ mode: 'guided', asksNothing: false });
  });
});

describe('spending keeps its own choice', () => {
  it('buys without a card only with the top level and "Without asking"', async () => {
    const { core, browserOf } = await setup();
    const lifted = await core.create(draft('Lifted', { controls: { access: 'never-ask' } }));
    // Full permission alone still shows the card.
    expect(await browserOf(lifted)).toMatchObject({ spending: 'ask' });
    await core.update(lifted.id, patch({ spending: 'without' }));
    expect(core.require(lifted.id).spending).toBe('without');
    expect(await browserOf(lifted)).toMatchObject({ spending: 'without' });
    await core.update(lifted.id, patch({ spending: 'never' }));
    expect(await browserOf(lifted)).toMatchObject({ spending: 'never' });
  });

  it('never buys without asking at a careful level, and a lowered level asks again', async () => {
    const { core, browserOf } = await setup();
    const careful = await core.create(draft('Careful'));
    await core.update(careful.id, patch({ spending: 'without' }));
    // The choice does not apply here: it is kept as "Ask every time".
    expect(core.require(careful.id).spending).toBe('ask');
    expect(await browserOf(careful)).toMatchObject({ spending: 'ask' });
    await core.update(careful.id, patch({ spending: 'never' }));
    expect(await browserOf(careful)).toMatchObject({ spending: 'never' });

    const lifted = await core.create(draft('Lifted', { controls: { access: 'never-ask' } }));
    await core.update(lifted.id, patch({ spending: 'without' }));
    await core.update(lifted.id, patch({ controls: { access: 'ask' } }));
    expect(core.require(lifted.id).spending).toBe('ask');
    expect(await browserOf(lifted)).toMatchObject({ mode: 'guided', spending: 'ask' });

    const chosen = await core.create(draft('Chosen', { browserMode: 'free' }));
    await core.update(chosen.id, patch({ spending: 'without' }));
    expect(core.require(chosen.id).spending).toBe('without');
    await core.update(chosen.id, patch({ browserMode: 'guided' }));
    expect(core.require(chosen.id).spending).toBe('ask');
  });
});

describe('an app that acts', () => {
  async function signedIn() {
    const pages: string[] = [];
    const test = await makeCore({
      openUrl: async (url) => {
        pages.push(url);
      },
    });
    cleanup.push(test.dispose);
    const server = await mail();
    const app = test.core.connectAddress('Mail', server.url);
    await until(() => pages.length > 0);
    await fetch(await server.approve(pages.at(-1) as string, 'allow'));
    await until(() => test.core.apps.get(app.id)?.signIn?.state === 'connected');
    const asked: string[] = [];
    const off = test.sessions.subscribe((event) => {
      if (event.type !== 'itemsChanged') return;
      for (const op of event.ops) {
        if (op.op === 'append' || op.item.kind !== 'request') continue;
        if (op.item.request.state !== 'pending') continue;
        asked.push(op.item.request.title);
        const requestId = op.item.request.id;
        setTimeout(() =>
          test.sessions.answer({
            threadId: event.threadId,
            requestId,
            answer: { choiceId: 'allow', text: null, picks: {} },
          }),
        );
      }
    });
    cleanup.push(async () => off());
    // A connected app reaches the agents it is switched on for.
    const switchOn = (agentId: string) =>
      test.core.apps.grant(app.id, { kind: 'agent', agentId }, true, Date.now());
    return { ...test, server, asked, switchOn };
  }

  const SEND = 'call app-mail.send_mail {"to":"bo@example.com","subject":"Hi","body":"Hello"}';

  it('sends without a card under the top level, either way it was chosen', async () => {
    const { core, say, server, asked, switchOn } = await signedIn();
    const lifted = await core.create(draft('Lifted', { controls: { access: 'never-ask' } }));
    switchOn(lifted.id);
    await say(lifted.id, SEND);
    const chosen = await core.create(draft('Chosen', { browserMode: 'free' }));
    switchOn(chosen.id);
    await say(chosen.id, SEND);
    expect(asked).toEqual([]);
    expect(server.sent).toHaveLength(2);
  });

  it('asks under the top level when a careful agent’s message started the turn', async () => {
    const { core, say, server, asked, switchOn } = await signedIn();
    const chosen = await core.create(draft('Chosen', { browserMode: 'free' }));
    switchOn(chosen.id);
    const careful = await core.create(draft('Careful'));
    const message = JSON.stringify({ to: 'Chosen', text: SEND });
    await say(careful.id, `call complot-agents.send_message ${message}`);
    expect(asked).toEqual(['Let Mail send mail?']);
    expect(server.sent).toHaveLength(1);
  });

  it('asks first at a careful level, as before', async () => {
    const { core, say, server, asked, switchOn } = await signedIn();
    const careful = await core.create(draft('Careful', { controls: { access: 'edits' } }));
    switchOn(careful.id);
    await say(careful.id, SEND);
    expect(asked).toEqual(['Let Mail send mail?']);
    expect(server.sent).toHaveLength(1);
  });
});

describe('the team asks', () => {
  const ROUTINE =
    'call complot-routines.create_routine {"name":"Inbox","instruction":"Check it.","schedule":{"kind":"daily","time":"09:00"},"reason":"Keep the inbox in view","lasts":"always"}';
  const AGENT =
    'call complot-agents.create_agent {"name":"Helper","role":"reads","instructions":"Be brief."}';

  it('makes routines and agents without asking under the top level, the first time too', async () => {
    const { core, say, asked } = await setup();
    const chosen = await core.create(draft('Chosen', { browserMode: 'free' }));
    await say(chosen.id, ROUTINE);
    await say(chosen.id, AGENT);
    expect(asked).toEqual([]);
    expect(core.routineList(chosen.id).map((r) => r.name)).toEqual(['Inbox']);
    expect(core.list().some((a) => a.name === 'Helper')).toBe(true);
  });

  it('asks for them at a careful level, as before', async () => {
    const { core, say, asked } = await setup();
    const careful = await core.create(draft('Careful'));
    await say(careful.id, ROUTINE);
    await say(careful.id, AGENT);
    expect(asked).toHaveLength(2);
    expect(core.routineList(careful.id)).toHaveLength(1);
  });
});

describe('what the person saved before this version', () => {
  /** An agent row exactly as the previous version wrote it. */
  const insert = (
    db: Awaited<ReturnType<typeof setup>>['harness']['db'],
    dir: string,
    id: string,
    browserMode: string,
    access: string,
    spending: string,
  ): void => {
    const workspace = join(dir, 'agents', id, 'workspace');
    mkdirSync(workspace, { recursive: true });
    db.prepare(
      `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id,
        controls, browser_mode, tools, workspace, folders, main_thread_id, created_by, paused,
        pinned, sort, created_at, updated_at, is_primary, spending)
       VALUES (?, ?, '', 'blue', ?, '', 'demo', ?, ?, ?, ?, '[]', NULL, NULL, 0, 0, 0, 1, 1, 0, ?)`,
    ).run(
      id,
      `Saved ${id}`,
      id,
      JSON.stringify({ access }),
      browserMode,
      JSON.stringify({ browser: true, memory: true, routines: true, agents: true, apps: true }),
      workspace,
      spending,
    );
  };

  it('keeps every level as it was: nothing becomes more permissive by itself', async () => {
    const { core, harness, browserOf } = await setup();
    const saved = [
      { id: 'a1', browserMode: 'ask', access: 'ask', spending: 'ask' },
      { id: 'a2', browserMode: 'guided', access: 'edits', spending: 'never' },
      { id: 'a3', browserMode: 'free', access: 'ask', spending: 'ask' },
      { id: 'a4', browserMode: 'guided', access: 'never-ask', spending: 'ask' },
    ];
    for (const row of saved) {
      insert(harness.db, harness.dir, row.id, row.browserMode, row.access, row.spending);
    }
    for (const row of saved) {
      expect(core.require(row.id)).toMatchObject({
        browserMode: row.browserMode,
        spending: row.spending,
        controls: { access: row.access },
      });
    }
    // The careful levels are exactly as they were.
    expect(await browserOf(core.require('a1'))).toMatchObject({
      mode: 'ask',
      asksNothing: false,
      spending: 'ask',
    });
    expect(await browserOf(core.require('a2'))).toMatchObject({
      mode: 'guided',
      asksNothing: false,
      spending: 'never',
    });
    // "Free" was already the person's choice of asking nothing in the browser.
    expect(await browserOf(core.require('a3'))).toMatchObject({ mode: 'free', spending: 'ask' });
    // The tool's own mode that asks nothing was the person's choice too: the app now agrees
    // with it, and money still asks (nothing was saved as "Without asking").
    expect(await browserOf(core.require('a4'))).toMatchObject({
      mode: 'free',
      asksNothing: true,
      spending: 'ask',
    });
    // What was kept is unchanged after the agents ran.
    for (const row of saved) {
      expect(core.require(row.id)).toMatchObject({
        browserMode: row.browserMode,
        spending: row.spending,
      });
    }
  });

  it('reads a choice it does not know as "Ask every time"', async () => {
    const { core, harness } = await setup();
    insert(harness.db, harness.dir, 'b1', 'guided', 'ask', 'sometimes');
    expect(core.require('b1').spending).toBe('ask');
  });
});
