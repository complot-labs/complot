import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DeskTerminal } from '../../shared/desk';
import { RpcServer } from '../../shared/rpc/server';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { Thread } from '../../shared/sessions';
import { CALLS, gateOf, TOPICS } from './gate';
import { ask, type TestPhone, Way } from './testing';
import { type PhoneSide, Visit } from './visit';

// A host, its sockets and other programs: on a busy computer each step takes its time.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});
const before = { ...process.env };
beforeAll(() => {
  process.env.COMPLOT_PROVIDERS = 'demo';
  process.env.COMPLOT_DEMO_DRIVER = '1';
});
afterAll(() => {
  process.env.COMPLOT_PROVIDERS = before.COMPLOT_PROVIDERS;
  delete process.env.COMPLOT_DEMO_DRIVER;
});

const closedCalls = Object.entries(CALLS).filter(([, rule]) => 'closed' in rule);
const closedTopics = Object.entries(TOPICS).filter(([, rule]) => 'closed' in rule);

describe('the closed list', () => {
  it('has a line, with a reason, for every method a host answers, and no other', async () => {
    const way = await Way.open(cleanup);
    expect(Object.keys(CALLS).sort()).toEqual([...way.kernel.methods].sort());
    for (const rule of [...Object.values(CALLS), ...Object.values(TOPICS)]) {
      expect('closed' in rule ? rule.closed : rule.why).toMatch(/\S{2}/);
    }
  });

  it('runs nothing of what is closed, whatever it is called with', async () => {
    const ran: string[] = [];
    let astray = 0;
    const gate = gateOf({} as Visit, () => {
      astray++;
    });
    const run = async (method: string): Promise<unknown> => {
      ran.push(method);
      return null;
    };
    const strange = ['constructor', '__proto__', 'toString', 'sessions', 'sessions.', '', 'a.b'];
    for (const method of [...closedCalls.map(([name]) => name), ...strange]) {
      await expect(gate.call(method, {}, run)).rejects.toMatchObject({ code: 'pocket.closed' });
    }
    expect(ran).toEqual([]);
    expect(astray).toBe(1);
    for (const topic of [...closedTopics.map(([name]) => name), ...strange]) {
      expect(gate.topic(topic)).toBe(false);
      expect(gate.event(topic, { secret: 1 })).toBeUndefined();
    }
  });

  it('refuses a field nobody named and a value of another kind', async () => {
    const gate = gateOf({} as Visit, () => undefined);
    const run = async (): Promise<unknown> => 'ran';
    const wrong: [string, unknown][] = [
      ['sessions.items', { threadId: 'a', beforeSeq: null, limit: 5, extra: 1 }],
      ['sessions.items', { threadId: 'a', beforeSeq: null, limit: 5000 }],
      ['sessions.items', { threadId: '../a', beforeSeq: null, limit: 5 }],
      ['sessions.items', []],
      ['sessions.items', null],
      ['sessions.items', 'x'],
      ['sessions.threads', { scope: { kind: 'project' }, archived: false }],
      [
        'sessions.threads',
        { scope: { kind: 'project', projectId: 'a', cwd: 'C:/' }, archived: false },
      ],
      ['projects.list', { all: true }],
      ['hosting.links', { threadId: 5 }],
      ['agents.drafts', { limit: 1e9 }],
    ];
    for (const [method, params] of wrong) {
      await expect(gate.call(method, params, run)).rejects.toMatchObject({
        code: 'invalid_params',
      });
    }
    expect(
      await gate.call('sessions.items', { threadId: 'a', beforeSeq: null, limit: 5 }, run),
    ).toBe('ran');
  });

  it('wakes no terminal whose tool would have to be installed first', async () => {
    const ran: string[] = [];
    const answers: Record<string, unknown> = {
      'desk.list': [
        { id: 'a', tool: 'codex' },
        { id: 'b', tool: 'claude' },
      ],
      'desk.tools': [
        { id: 'codex', installed: false, install: 'npm install -g something' },
        { id: 'claude', installed: true },
      ],
    };
    const run = async (method: string): Promise<unknown> => {
      ran.push(method);
      return answers[method] ?? 'ran';
    };
    const visit = new Visit({ run, phone: {} as PhoneSide, picturesDir: 'C:\\none' });
    const gate = gateOf(visit, () => undefined);
    await expect(gate.call('desk.wake', { id: 'a' }, run)).rejects.toMatchObject({
      code: 'pocket.not_found',
    });
    expect(ran).not.toContain('desk.wake');
    expect(await gate.call('desk.wake', { id: 'b', cols: 40, rows: 20 }, run)).toBe('ran');
  });

  it('gives nothing without limits by changing what a word means', async () => {
    // A tool whose “As configured” asks under one agent and stops asking under another.
    const run = async (method: string, params?: unknown): Promise<unknown> => {
      if (method === 'sessions.thread') return { ...thread, id: 'a' };
      if (method !== 'sessions.controls') return 'ran';
      const { values } = params as { values: Record<string, string> };
      const free = values.agent === 'build' ? 'unrestricted' : 'none';
      const option = (id: string, risk: string) => ({ id, label: id, risk });
      return [
        {
          id: 'agent',
          role: 'other',
          value: values.agent,
          options: [option('build', 'none'), option('review', 'none')],
        },
        {
          id: 'mode',
          role: 'access',
          value: values.mode,
          options: [option('ask', 'none'), option('config', free)],
        },
      ];
    };
    let thread: object = { scope: { kind: 'project' }, providerId: 'x' };
    const visit = new Visit({ run, phone: {} as PhoneSide, picturesDir: 'C:\\none' });
    const gate = gateOf(visit, () => undefined);
    const set = (controls: object): Promise<unknown> =>
      gate.call('sessions.updateThread', { id: 'a', controls }, run);
    thread = { ...thread, controls: { agent: 'review', mode: 'config' } };
    await expect(set({ agent: 'build' })).rejects.toMatchObject({ code: 'pocket.unrestricted' });
    thread = { ...thread, controls: { agent: 'build', mode: 'ask' } };
    await expect(set({ mode: 'config' })).rejects.toMatchObject({ code: 'pocket.unrestricted' });
    expect(await set({ agent: 'review', mode: 'config' })).toBe('ran');
    // Given at the computer, it stays while other things change.
    thread = { ...thread, controls: { agent: 'build', mode: 'config' } };
    expect(await set({ mode: 'config' })).toBe('ran');
  });

  it('takes what is not known for the worst, and changes nothing of a thread by it', async () => {
    type Listed = { id: string; risk: string; riskUnknown?: true };
    let modes: Listed[] | null = null;
    let controls: Record<string, string> = {};
    const ran: string[] = [];
    const run = async (method: string, params?: unknown): Promise<unknown> => {
      ran.push(method);
      if (method === 'sessions.thread') {
        return { id: 'a', scope: { kind: 'project' }, providerId: 'x', controls };
      }
      if (method === 'projects.list') return [{ id: 'p' }];
      if (method === 'sessions.defaults') return controls;
      if (method !== 'sessions.controls') return 'ran';
      const { values } = params as { values: Record<string, string> };
      const levels = ['low', 'high'].map((id) => ({ id, risk: 'none' }));
      const effort = {
        id: 'effort',
        role: 'effort',
        value: values.effort ?? 'low',
        options: levels,
      };
      const mode = {
        id: 'mode',
        role: 'access',
        value: values.mode ?? 'ask',
        options: modes ?? [],
      };
      return modes === null ? [effort] : [effort, mode];
    };
    const visit = new Visit({ run, phone: {} as PhoneSide, picturesDir: 'C:\\none' });
    const gate = gateOf(visit, () => undefined);
    const set = (wanted: object): Promise<unknown> =>
      gate.call('sessions.updateThread', { id: 'a', controls: wanted }, run);
    const start = (wanted: object): Promise<unknown> =>
      gate.call(
        'code.startThread',
        {
          projectId: 'p',
          workspace: 'root',
          baseRef: null,
          providerId: 'x',
          controls: wanted,
          firstMessage: 'x',
          attachments: [],
        },
        run,
      );
    const notKnown = { code: 'pocket.not_known' };
    const ask = { id: 'ask', risk: 'none' };
    const unread: Listed = { id: 'config', risk: 'elevated', riskUnknown: true };
    // Its list of modes is not here at all.
    controls = { effort: 'low', mode: 'config' };
    await expect(set({ effort: 'high' })).rejects.toMatchObject(notKnown);
    // One of them is, and nobody could read what it does.
    modes = [ask, unread];
    controls = { effort: 'low', mode: 'ask' };
    await expect(set({ mode: 'config' })).rejects.toMatchObject(notKnown);
    await expect(start({ mode: 'config' })).rejects.toMatchObject(notKnown);
    // The careful one is known: what else changes is the person's to choose.
    expect(await set({ effort: 'high' })).toBe('ran');
    // Standing at one that is not known, nothing round it changes from a phone either.
    controls = { effort: 'low', mode: 'config' };
    await expect(set({ effort: 'high' })).rejects.toMatchObject(notKnown);
    await expect(start({ effort: 'high' })).rejects.toMatchObject(notKnown);
    // Back to the careful one it may always go, and what the computer set starts as it is.
    expect(await set({ mode: 'ask' })).toBe('ran');
    expect(await start({})).toBe('ran');
    // A mode the tool no longer lists is not known either.
    controls = { effort: 'low', mode: 'gone' };
    await expect(set({ effort: 'high' })).rejects.toMatchObject(notKnown);
    // Asked again once the list is read: it is what it is.
    modes = [ask, { id: 'config', risk: 'elevated' }];
    controls = { effort: 'low', mode: 'ask' };
    expect(await set({ mode: 'config' })).toBe('ran');
    modes = [ask, { id: 'config', risk: 'unrestricted' }];
    await expect(set({ mode: 'config' })).rejects.toMatchObject({ code: 'pocket.unrestricted' });
  });

  it('changes an agent by its model and its effort alone, on a tool that is ready', async () => {
    type Listed = {
      id: string;
      risk: string;
      riskUnknown?: true;
      mode?: true;
      unavailable?: string;
    };
    const all = (options: Listed[]) =>
      options.map((option) => ({ unavailable: null, ...option, label: option.id }));
    const plain = (...ids: string[]): Listed[] => ids.map((id) => ({ id, risk: 'none' }));
    let modes: Record<string, Listed[]> = {};
    let state = 'ready';
    const agent = {
      id: 'nora',
      providerId: 'one',
      controls: { model: 'big', effort: 'low', mode: 'free' } as Record<string, string>,
      personSetup: true,
      instructions: 'private',
      workspace: 'C:\\agents\\nora',
      folders: [{ path: 'C:\\work', access: 'read' }],
    };
    const ran: unknown[] = [];
    const run = async (method: string, params?: unknown): Promise<unknown> => {
      if (method === 'agents.list') return [agent];
      if (method === 'sessions.providers') {
        return [
          { id: 'one', state: 'ready', capabilities: ['tools', 'instructions'] },
          { id: 'two', state, capabilities: ['tools', 'instructions'] },
          { id: 'bare', state: 'ready', capabilities: ['instructions'] },
        ];
      }
      if (method === 'agents.update') {
        ran.push(params);
        return agent;
      }
      const { providerId, values } = params as {
        providerId: string;
        values: typeof agent.controls;
      };
      const control = (id: string, role: string, options: Listed[], first: string) => ({
        id,
        role,
        options: all(options),
        value: values[id] ?? first,
        defaultValue: first,
      });
      const efforts = [
        ...plain('low', 'high'),
        { id: 'always', risk: 'none', mode: true as const },
      ];
      const models = [
        ...plain('big', 'small'),
        { id: 'paid', risk: 'none', unavailable: 'No plan' },
      ];
      return [
        control('model', 'model', models, 'big'),
        control('effort', 'effort', efforts, 'low'),
        control('style', 'other', plain('plan', 'build'), 'build'),
        ...(modes[providerId] === undefined
          ? []
          : [control('mode', 'access', modes[providerId], modes[providerId][0]?.id ?? '')]),
      ];
    };
    const visit = new Visit({ run, phone: {} as PhoneSide, picturesDir: 'C:\\none' });
    const gate = gateOf(visit, () => undefined);
    const kept = {
      name: null,
      role: null,
      color: null,
      faceSeed: null,
      instructions: null,
      browserMode: null,
      tools: null,
      folders: null,
      pinned: null,
    };
    const set = (controls: object, providerId: string | null = null, more: object = {}) =>
      gate.call(
        'agents.update',
        { id: 'nora', patch: { ...kept, providerId, controls, ...more } },
        run,
      );
    const invalid = { code: 'invalid_params' };

    // What the computer gave it stays while its model and effort change; nothing else goes out.
    modes = { one: [...plain('ask'), { id: 'free', risk: 'unrestricted' }], two: plain('ask') };
    const answer = await set({ model: 'small', effort: 'high' });
    expect(ran).toEqual([
      {
        id: 'nora',
        patch: { ...kept, providerId: null, controls: { model: 'small', effort: 'high' } },
      },
    ]);
    expect(answer).toMatchObject({ instructions: '', workspace: '', folders: [] });
    expect(answer).not.toHaveProperty('personSetup');

    for (const controls of [
      { mode: 'ask' },
      { style: 'plan' },
      { nothing: 'x' },
      { model: 'huge' },
      { model: 'paid' },
      { effort: 'always' },
      { model: 'small', mode: 'ask' },
    ]) {
      await expect(set(controls)).rejects.toMatchObject(invalid);
    }
    for (const more of [
      { name: 'x' },
      { instructions: 'x' },
      { browserMode: 'free' },
      { tools: { browser: true } },
      { folders: [] },
      { pinned: true },
      { spending: 'without' },
      { personSetup: true },
    ]) {
      await expect(set({ model: 'small' }, null, more)).rejects.toMatchObject(invalid);
    }
    await expect(
      gate.call(
        'agents.update',
        { id: 'otto', patch: { ...kept, providerId: null, controls: { model: 'small' } } },
        run,
      ),
    ).rejects.toMatchObject({ code: 'pocket.not_found' });
    expect(ran).toHaveLength(1);

    // Another tool, only where it would stand at a mode that is known to ask.
    await set({ model: 'small' }, 'two');
    expect(ran).toHaveLength(2);
    modes = { ...modes, two: [{ id: 'free', risk: 'unrestricted' }, ...plain('ask')] };
    await set({ model: 'small' }, 'two');
    expect(ran).toHaveLength(3);
    await expect(set({ model: 'small', mode: 'ask' }, 'two')).rejects.toMatchObject(invalid);
    const notKnown = { code: 'pocket.not_known' };
    for (const two of [
      undefined,
      [{ id: 'free', risk: 'unrestricted' }],
      [{ id: 'edits', risk: 'elevated' }],
      [{ id: 'own', risk: 'none', riskUnknown: true as const }],
    ]) {
      modes = { one: plain('ask'), ...(two === undefined ? {} : { two }) };
      await expect(set({ model: 'small' }, 'two')).rejects.toMatchObject(notKnown);
    }
    modes = { one: plain('ask'), two: plain('ask') };
    state = 'signedOut';
    for (const tool of ['two', 'bare', 'none']) {
      await expect(set({ model: 'small' }, tool)).rejects.toMatchObject({
        code: 'pocket.not_found',
      });
    }
    expect(ran).toHaveLength(3);
  });

  it('merges only the commit the phone showed', async () => {
    const shown = { number: 7, headSha: 'a'.repeat(40) };
    let now = shown;
    const facts = () => ({ head: 'b'.repeat(40), branch: 'x', root: 'C:\\p', pullRequest: now });
    const given: unknown[] = [];
    const run = async (method: string, params?: unknown): Promise<unknown> => {
      if (method === 'projects.list') return [{ id: 'p', path: 'C:\\p' }];
      if (method === 'code.workspaces') return [];
      if (method === 'git.nextStep') return { action: 'merge', facts: facts() };
      given.push(params);
      return {
        error: { code: 'git.failed', message: 'KEY=1', data: { stderr: 'KEY=1' } },
        next: { facts: {} },
      };
    };
    const phone = { operations: new Set<string>() } as unknown as PhoneSide;
    const gate = gateOf(new Visit({ run, phone, picturesDir: 'C:\\none' }), () => undefined);
    const options = Object.fromEntries(
      [
        'operationId',
        'threadId',
        'newBranch',
        'branchName',
        'commitMessage',
        'pullRequest',
        'draft',
        'paths',
      ].map((name) => [name, null]),
    );
    const merge = (pullRequest: unknown): Promise<unknown> =>
      gate.call(
        'git.ship',
        { folder: 'C:\\p', plan: { action: 'merge', facts: { ...facts(), pullRequest } }, options },
        run,
      );
    now = { number: 7, headSha: 'c'.repeat(40) };
    await expect(merge(shown)).rejects.toMatchObject({ code: 'git.branch_changed' });
    await expect(merge(null)).rejects.toMatchObject({ code: 'git.branch_changed' });
    expect(given).toEqual([]);
    now = shown;
    // And what git printed stays here.
    expect(JSON.stringify(await merge(shown))).not.toContain('KEY=1');
    expect(given).toHaveLength(1);
  });

  it('is never forgotten: the server takes no phone without a gate', () => {
    const server = new RpcServer({ resolve: () => () => 1 });
    const [, its] = createMemoryTransportPair();
    expect(() => server.accept(its, { id: 'phone:1', kind: 'phone' })).toThrow('gate');
    expect(server.connectionCount).toBe(0);
  });
});

/** A host with a project (a repository), a thread in it, a file elsewhere and a phone. */
async function house(): Promise<{
  way: Way;
  phone: TestPhone;
  cookie: string;
  folder: string;
  thread: Thread;
}> {
  const way = await (await Way.open(cleanup)).on();
  const folder = join(way.dir, 'work');
  mkdirSync(folder);
  const git = (...args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: folder });
  };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  git('remote', 'add', 'origin', 'https://someone:s3cret-token@127.0.0.1:1/a/b.git');
  writeFileSync(join(folder, 'a.txt'), 'two\n');
  const project = await way.window.call('projects.add', { path: folder, name: 'work' });
  await way.window.call('projects.refresh', { id: project.id });
  await expect
    .poll(async () => (await way.window.call('sessions.providers'))[0]?.state, { timeout: 10_000 })
    .toBe('ready');
  const { thread } = await way.window.call('code.startThread', {
    projectId: project.id,
    workspace: 'root',
    baseRef: null,
    providerId: 'demo',
    controls: {},
    firstMessage: 'hello',
    attachments: [],
  });
  const cookie = await way.pair();
  return { way, phone: await way.phone(cookie), cookie, folder, thread };
}

describe('a paired phone', () => {
  it('reads what the window reads, without accounts, sign-ins and what runs here', async () => {
    const { phone, folder } = await house();
    const providers = JSON.stringify(await phone.call('sessions.providers'));
    expect(providers).toContain('"account":null');
    expect(providers).toContain('"path":null');
    const projects = JSON.stringify(await phone.call('projects.list'));
    expect(projects).toContain(JSON.stringify(folder));
    expect(projects).not.toContain('s3cret-token');
    for (const method of ['settings.getAll', 'pocket.invite', 'accounts.homes', 'system.info']) {
      await expect(phone.call(method)).rejects.toThrow('pocket.closed');
    }
    expect(Object.keys((await phone.call('pocket.look')) as object).sort()).toEqual([
      'accent',
      'accentColor',
      'contrast',
      'defaultBranch',
      'deleteBranchOnMerge',
      'diffPalette',
      'language',
      'mergeMethod',
      'showReasoning',
    ]);
  });

  it('is told how the app is drawn when that changes, and no other setting', async () => {
    const { way, phone } = await house();
    phone.send({ kind: 'subscribe', topic: 'pocket.lookChanged' });
    phone.send({ kind: 'subscribe', topic: 'settings.changed' });
    await phone.call('projects.list');
    await way.window.call('settings.set', { key: 'terminal.env', value: 'TOKEN=abc' });
    await way.window.call('settings.set', { key: 'general.language', value: 'es' });
    const told = await phone.until((frame) => frame.kind === 'event');
    expect(told).toMatchObject({ topic: 'pocket.lookChanged', payload: { language: 'es' } });
    expect(JSON.stringify(phone.frames)).not.toContain('TOKEN');
  });

  it('gives no thread an access without limits, by any way', async () => {
    const { way, phone, thread } = await house();
    const update = (controls: object | null, more: object = {}): Promise<unknown> =>
      phone.call('sessions.updateThread', {
        id: thread.id,
        title: null,
        cwd: null,
        archived: null,
        unread: null,
        controls,
        ...more,
      });
    await expect(update({ access: 'never-ask' })).rejects.toThrow('pocket.unrestricted');
    await expect(update({ access: 'nothing-like-it' })).rejects.toThrow('pocket.not_known');
    await expect(update({ effort: 'nothing-like-it' })).rejects.toThrow('invalid_params');
    await expect(update(null, { cwd: 'C:\\' })).rejects.toThrow('invalid_params');
    await expect(update(null, { title: 'x' })).rejects.toThrow('invalid_params');
    expect(await update({ access: 'edits' })).toMatchObject({ controls: { access: 'edits' } });
    const start = {
      projectId: thread.scope.kind === 'project' ? thread.scope.projectId : '',
      workspace: 'root',
      baseRef: null,
      providerId: 'demo',
      firstMessage: 'more',
      attachments: [],
    };
    await expect(
      phone.call('code.startThread', { ...start, controls: { access: 'never-ask' } }),
    ).rejects.toThrow('pocket.unrestricted');
    for (const more of [{ accountHome: 'x' }, { resume: { sessionId: 'x', title: null } }]) {
      await expect(
        phone.call('code.startThread', { ...start, controls: {}, ...more }),
      ).rejects.toThrow('invalid_params');
    }
    // What the person gave at the computer stays as it is.
    await way.window.call('sessions.updateThread', {
      id: thread.id,
      title: null,
      cwd: null,
      archived: null,
      unread: null,
      controls: { access: 'never-ask' },
    });
    expect(await update({ access: 'never-ask', effort: 'medium' })).toMatchObject({
      controls: { access: 'never-ask' },
    });
  });

  it('gives an agent another model, which its next turn uses, and nothing else', async () => {
    const { way, phone } = await house();
    const made = await way.window.call('agents.create', {
      name: 'Nora',
      role: 'Mail',
      color: null,
      faceSeed: null,
      instructions: 'Write short letters',
      providerId: 'demo',
      controls: { access: 'edits' },
      browserMode: null,
      tools: null,
      folders: [],
    });
    const { threadId } = await way.window.call('agents.send', {
      agentId: made.id,
      threadId: null,
      text: 'hello',
      whenBusy: 'auto',
    });
    const list = await way.window.call('sessions.controls', { providerId: 'demo', values: {} });
    const model = list.find((control) => control.role === 'model');
    const other = model?.options.find((option) => option.id !== model.value)?.id ?? '';
    const patch = {
      name: null,
      role: null,
      color: null,
      faceSeed: null,
      instructions: null,
      providerId: null,
      browserMode: null,
      tools: null,
      folders: null,
      pinned: null,
    };
    const answer = await phone.call('agents.update', {
      id: made.id,
      patch: { ...patch, controls: { model: other, effort: 'medium' } },
    });
    expect(answer).toMatchObject({ controls: { model: other, effort: 'medium', access: 'edits' } });
    expect(JSON.stringify(answer)).not.toContain('Write short letters');
    expect(await way.window.call('sessions.thread', { id: threadId })).toMatchObject({
      controls: { model: other, effort: 'medium', access: 'edits' },
    });
    await expect(
      phone.call('agents.update', {
        id: made.id,
        patch: { ...patch, controls: { access: 'never-ask' } },
      }),
    ).rejects.toThrow('invalid_params');
    await expect(
      phone.call('agents.update', { id: made.id, patch: { ...patch, name: 'X', controls: {} } }),
    ).rejects.toThrow('invalid_params');
    expect((await way.window.call('agents.list'))[0]).toMatchObject({
      name: 'Nora',
      instructions: 'Write short letters',
      controls: { access: 'edits' },
    });
  });

  it('installs the version that waits, and says neither an address nor an error', async () => {
    const { way, phone } = await house();
    const main = way.main();
    const asked: unknown[] = [];
    main.on('updates.installRequested', (request) => asked.push(request));
    const installer = 'https://example.test/setup.exe';
    await main.call('updates.report', { kind: 'error', message: 'no', checkedAt: 7, installer });
    expect(await phone.ask('updates.state')).toMatchObject({
      result: { kind: 'idle', checkedAt: 7 },
    });
    expect(await phone.ask('updates.install')).toMatchObject({ kind: 'error' });
    expect(asked).toEqual([]);
    await main.call('updates.report', { kind: 'ready', version: '9.9.9' });
    expect(await phone.ask('updates.state')).toMatchObject({
      result: { kind: 'ready', version: '9.9.9' },
    });
    expect(await phone.ask('updates.install', { version: '1.0.0' })).toMatchObject({
      kind: 'error',
    });
    expect(await phone.ask('updates.install')).toMatchObject({ kind: 'result' });
    await vi.waitFor(() => expect(asked).toMatchObject([{ from: 'phone' }]));
    await way.window.call('updates.install');
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]).not.toHaveProperty('from');
  });

  it('works in the folder of a thread or a project, and in no other', async () => {
    const { way, phone, folder } = await house();
    expect(await phone.call('git.status', { folder })).toMatchObject({ branch: 'main' });
    expect(await phone.call('git.status', { folder: folder.toUpperCase() })).toMatchObject({
      branch: 'main',
    });
    const link = join(way.dir, 'link');
    symlinkSync(way.dir, link, 'junction');
    expect(await phone.call('git.status', { folder: join(link, 'work') })).toMatchObject({
      branch: 'main',
    });
    for (const other of [
      way.dir,
      `${folder}\\..`,
      join(folder, '.git'),
      '.',
      'C:\\',
      '\\\\server\\share',
      '\\\\?\\C:\\',
    ]) {
      await expect(phone.call('git.status', { folder: other })).rejects.toThrow('pocket.not_found');
    }
  });

  it('reads the change of a file inside it, and of none outside', async () => {
    const { way, phone, folder } = await house();
    symlinkSync(way.dir, join(folder, 'out'), 'junction');
    const read = (path: string, scope: object = { kind: 'uncommitted' }): Promise<unknown> =>
      phone.call('git.fileDiff', {
        folder,
        scope,
        path,
        force: false,
        context: null,
        ignoreWhitespace: false,
      });
    expect(await read('a.txt')).toMatchObject({ added: 1, removed: 1 });
    for (const path of ['../secret.txt', 'out/secret.txt', '/secret.txt', 'C:/a', 'a.txt:x']) {
      await expect(read(path)).rejects.toThrow('pocket.not_found');
    }
    for (const scope of [
      { kind: 'commit', ref: 'HEAD' },
      { kind: 'range', from: 'HEAD~1', to: 'HEAD' },
      { kind: 'branch', base: '--output=x' },
      { kind: 'snapshots', from: 'HEAD', to: null },
    ]) {
      await expect(read('a.txt', scope)).rejects.toThrow('invalid_params');
    }
  });

  it('ships what it saw, by the host’s own plan', async () => {
    const { phone, folder, thread } = await house();
    const plan = (await phone.call('git.nextStep', { folder })) as {
      action: string;
      facts: { head: string; branch: string };
    };
    const options = {
      operationId: 'op-1',
      threadId: thread.id,
      newBranch: false,
      branchName: null,
      commitMessage: { subject: 'second', body: '' },
      pullRequest: null,
      draft: null,
      paths: null,
    };
    const ship = (its: object, more: object = {}): Promise<unknown> =>
      phone.call('git.ship', { folder, plan: its, options: { ...options, ...more } });
    const moved = { ...plan, facts: { ...plan.facts, head: 'a'.repeat(40) } };
    await expect(ship({ ...moved, action: 'commit' })).rejects.toThrow('git.branch_changed');
    await expect(ship({ ...plan, action: 'merge' })).rejects.toThrow('hosting.not_mergeable');
    await expect(ship({ ...plan, action: 'discard' })).rejects.toThrow('invalid_params');
    await expect(ship({ ...plan, action: 'commit' }, { paths: ['../x'] })).rejects.toThrow(
      'pocket.not_found',
    );
    await expect(phone.call('git.cancel', { operationId: 'someone-elses' })).rejects.toThrow(
      'invalid_params',
    );
    expect(await ship({ ...plan, action: 'commit' })).toMatchObject({
      ok: true,
      commit: { subject: 'second' },
    });
  });

  it('hears the words of the threads on its screen alone', async () => {
    const { way, phone, thread } = await house();
    phone.send({ kind: 'subscribe', topic: 'sessions.itemsChanged' });
    const send = (text: string): Promise<unknown> =>
      way.window.call('sessions.send', {
        threadId: thread.id,
        text,
        attachments: [],
        whenBusy: 'queue',
      });
    const said = (words: string): boolean =>
      phone.frames.some(
        ({ topic, payload }) =>
          topic === 'sessions.itemsChanged' && JSON.stringify(payload).includes(words),
      );
    await phone.call('projects.list');
    await send('not on its screen');
    await expect
      .poll(async () => (await way.window.call('sessions.thread', { id: thread.id }))?.state, {
        timeout: 15_000,
      })
      .toBe('idle');
    await phone.call('projects.list');
    expect(said('not on its screen')).toBe(false);
    await expect(
      phone.call('pocket.watch', { threadIds: ['nobody'], terminalIds: [] }),
    ).rejects.toThrow('pocket.not_found');
    await phone.call('pocket.watch', { threadIds: [thread.id], terminalIds: [] });
    await send('on its screen');
    await expect.poll(() => said('on its screen'), { timeout: 10_000 }).toBe(true);
  });

  it('sends only pictures of its own', async () => {
    const { way, phone, folder, thread } = await house();
    for (const path of [
      join(way.dir, 'secret.txt'),
      join(folder, 'a.txt'),
      join(way.dir, 'attachments', '..', 'secret.txt'),
      '\\\\server\\share\\a.png',
    ]) {
      await expect(
        phone.call('sessions.send', {
          threadId: thread.id,
          text: 'look',
          attachments: [{ kind: 'file', path, name: 'a' }],
          whenBusy: 'queue',
        }),
      ).rejects.toThrow('invalid_params');
    }
  });

  it('gets a picture of a thread by a name of its own, never a file by its path', async () => {
    const { way, phone, cookie, folder, thread } = await house();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    writeFileSync(join(folder, 'shot.png'), png);
    writeFileSync(join(folder, '.env'), 'TOKEN=abc');
    writeFileSync(join(way.dir, 'other.png'), png);
    symlinkSync(way.dir, join(folder, 'away'), 'junction');
    const get = async (path: string, at: number, width: number | null = null) => {
      const id = String(at).padStart(32, '0');
      const answer = ask(way.port, `/door/file/${id}`, { headers: { cookie } });
      // Named after it was asked for, as a page does.
      await phone.call('pocket.file', { id, threadId: thread.id, path, width });
      return answer;
    };
    const shot = await get(join(folder, 'shot.png'), 1);
    expect(shot.status).toBe(200);
    expect(shot.headers['content-type']).toBe('image/png');
    expect(String(shot.headers['content-security-policy'])).toContain('sandbox');
    const paths = [
      join(folder, '.env'),
      join(folder, 'a.txt'),
      join(way.dir, 'other.png'),
      join(folder, 'away', 'other.png'),
      join(folder, '..', 'other.png'),
      join(way.dir, 'complot.db'),
    ];
    for (const [at, path] of paths.entries()) {
      expect((await get(path, at + 10)).status).toBe(404);
    }
    // Another phone's name for it opens nothing.
    const other = await way.pair();
    const id = '1'.padStart(32, '0');
    const waited = ask(way.port, `/door/file/${id}`, { headers: { cookie: other } });
    expect((await waited).status).toBe(404);
  });
});

describe('the terminals', () => {
  it('are those of the Terminals view: read, typed in and woken, never sized', async () => {
    const { way, phone, thread } = await house();
    const projectId = thread.scope.kind === 'project' ? thread.scope.projectId : '';
    const own = await way.window.call('terminal.create', { cwd: way.dir });
    for (const [method, more] of [
      ['terminal.attach', {}],
      ['terminal.write', { data: 'echo hi\r' }],
    ] as const) {
      await expect(phone.call(method, { id: own.id, ...more })).rejects.toThrow('pocket.not_found');
    }
    const desk = (await way.window.call('desk.open', { projectId, tool: null })) as DeskTerminal;
    await expect
      .poll(async () => (await way.window.call('desk.list'))[0]?.terminalId ?? null, {
        timeout: 20_000,
      })
      .not.toBeNull();
    const id = (await way.window.call('desk.list'))[0]?.terminalId ?? '';
    phone.send({ kind: 'subscribe', topic: 'terminal.output' });
    const read = (await phone.call('terminal.attach', { id })) as { info: { pid: number } };
    expect(read.info.pid).toBe(0);
    await phone.call('pocket.watch', { threadIds: [], terminalIds: [id] });
    await phone.call('terminal.write', { id, data: "echo ('from-' + 'the-phone')\r" });
    await phone.until(
      ({ topic, payload }) =>
        topic === 'terminal.output' && JSON.stringify(payload).includes('from-the-phone'),
      20_000,
    );
    await expect(phone.call('terminal.resize', { id, cols: 40, rows: 20 })).rejects.toThrow(
      'pocket.closed',
    );
    await expect(phone.call('terminal.create', { cwd: way.dir })).rejects.toThrow('pocket.closed');
    await expect(phone.call('desk.wake', { id: desk.id, command: 'calc' })).rejects.toThrow(
      'invalid_params',
    );
    // More than a person pastes, at once or again and again.
    await expect(phone.call('terminal.write', { id, data: ' '.repeat(65 * 1024) })).rejects.toThrow(
      'invalid_params',
    );
    const paste = { id, data: ' '.repeat(60 * 1024) };
    for (let at = 0; at < 4; at++) await phone.call('terminal.write', paste);
    await expect(phone.call('terminal.write', paste)).rejects.toThrow('pocket.busy');
  });
});

describe('a phone that makes no sense', () => {
  const phoneOf = async (): Promise<TestPhone> => (await (await Way.open(cleanup)).on()).phone();

  it('is closed for what is not a message', async () => {
    for (const nonsense of [
      'not json',
      '[]',
      '5',
      '{"kind":"request","id":"1","method":"projects.list"}',
      '{"kind":"ready"}',
      '{"kind":"event","topic":"x","payload":1}',
      `{"kind":"request","id":1,"method":"${'a'.repeat(200)}"}`,
    ]) {
      const phone = await phoneOf();
      phone.send(nonsense);
      expect(await phone.ended()).toBe(4002);
    }
    const phone = await phoneOf();
    phone.socket.send(Buffer.from([1, 2, 3]) as unknown as string);
    expect(await phone.ended()).toBe(4002);
  });

  it('is closed for one too large, for too many, and for asking what is closed', async () => {
    const large = await phoneOf();
    large.send({ kind: 'request', id: 1, method: 'projects.list', params: 'x'.repeat(600_000) });
    expect(await large.ended()).toBe(1009);
    const fast = await phoneOf();
    for (let at = 0; at < 200; at++) fast.send({ kind: 'beat' });
    expect(await fast.ended()).toBe(4002);
    const curious = await phoneOf();
    for (let at = 0; at < 25; at++) {
      curious.send({ kind: 'request', id: at, method: 'settings.getAll' });
    }
    expect(await curious.ended()).toBe(4002);
  });

  it('hears in one word that an answer is the one it has', async () => {
    const phone = await phoneOf();
    const first = await phone.ask('projects.list');
    expect(first).toMatchObject({ kind: 'result', result: [] });
    const again = await phone.ask('projects.list', undefined, { known: first.tag });
    expect(again).toEqual({ kind: 'same', id: again.id });
    expect(await phone.ask('projects.list', undefined, { known: 'other' })).toMatchObject({
      kind: 'result',
      tag: first.tag,
    });
  });
});
