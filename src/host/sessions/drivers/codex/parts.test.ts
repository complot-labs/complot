/** The driver's pure parts: wire framing, limits, tool items, requests, one-shot writing. */

import { describe, expect, it } from 'vitest';
import { pathsFromFolder } from '../../../../shared/paths';
import { execArgs, execError, parseResult } from './generate.ts';
import { knownMethods } from './index.ts';
import type { LineTransport } from './jsonrpc.ts';
import { lineSplitter, NO_REPLY, RpcConnection, RpcFailure } from './jsonrpc.ts';
import { LimitsStore, windowLabel } from './limits.ts';
import type { CommandApprovalParams, RateLimitSnapshot } from './protocol.ts';
import { loadFixture } from './replay.ts';
import {
  commandApproval,
  elicitation,
  fileChangeApproval,
  permissionsApproval,
  userInput,
} from './requests.ts';
import { maskSecrets, WireSanitizer } from './sanitize.ts';
import { stringsFor } from './strings.ts';
import { choose } from './test-support.ts';
import { changeStats, OutputTail, readItem, toolsFromItem } from './tools.ts';

describe('lineSplitter', () => {
  it('joins lines across chunks and strips a carriage return', () => {
    const lines: string[] = [];
    const feed = lineSplitter(
      (line) => lines.push(line),
      () => undefined,
    );
    feed('{"a":1}\r\n{"b"');
    feed(':2}\n\n{"c":3}');
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '']);
    feed('\n');
    expect(lines.at(-1)).toBe('{"c":3}');
  });

  it('drops an oversized line whole and keeps reading after it', () => {
    const lines: string[] = [];
    const dropped: number[] = [];
    const feed = lineSplitter(
      (line) => lines.push(line),
      (length) => dropped.push(length),
      8,
    );
    feed('0123456');
    feed('789abc\nok\n');
    expect(dropped).toEqual([13]);
    expect(lines).toEqual(['ok']);
  });
});

function pipe() {
  const written: Record<string, unknown>[] = [];
  let deliver: (line: string) => void = () => undefined;
  let close: (error: string | null) => void = () => undefined;
  const transport: LineTransport = {
    write: (line) => written.push(JSON.parse(line) as Record<string, unknown>),
    onLine: (listener) => {
      deliver = listener;
    },
    onClose: (listener) => {
      close = listener;
    },
    end: () => close(null),
  };
  return {
    transport,
    written,
    deliver: (message: object) => deliver(JSON.stringify(message)),
    close: (e: string | null) => close(e),
  };
}

const quiet = { debug: () => undefined, warn: () => undefined };

describe('RpcConnection', () => {
  it('matches replies to requests and turns errors into failures', async () => {
    const wire = pipe();
    const rpc = new RpcConnection(
      wire.transport,
      { onNotification: () => undefined, onRequest: async () => null },
      quiet,
    );
    const first = rpc.request<{ ok: boolean }>('model/list', { limit: 1 });
    const second = rpc.request('thread/start', {});
    expect(wire.written).toEqual([
      { id: 1, method: 'model/list', params: { limit: 1 } },
      { id: 2, method: 'thread/start', params: {} },
    ]);
    wire.deliver({ id: 2, error: { code: -32600, message: 'missing field `cwd`' } });
    wire.deliver({ id: 1, result: { ok: true } });
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).rejects.toBeInstanceOf(RpcFailure);
  });

  it('answers requests from the tool, stays silent for NO_REPLY and fails pending calls on close', async () => {
    const wire = pipe();
    const notes: string[] = [];
    const rpc = new RpcConnection(
      wire.transport,
      {
        onNotification: (method) => notes.push(method),
        onRequest: async (method) => {
          if (method === 'item/tool/requestUserInput') return NO_REPLY;
          if (method === 'unknown/thing') throw new RpcFailure(method, -32601, 'not supported');
          return { decision: 'accept' };
        },
      },
      quiet,
    );
    wire.deliver({ method: 'turn/started', params: {} });
    wire.deliver({ id: 0, method: 'item/commandExecution/requestApproval', params: {} });
    wire.deliver({ id: 1, method: 'item/tool/requestUserInput', params: {} });
    wire.deliver({ id: 2, method: 'unknown/thing', params: {} });
    await new Promise((done) => setImmediate(done));
    expect(notes).toEqual(['turn/started']);
    expect(wire.written).toEqual([
      { id: 0, result: { decision: 'accept' } },
      { id: 2, error: { code: -32601, message: 'not supported' } },
    ]);
    const pending = rpc.request('turn/start', {});
    wire.close('the tool exited');
    await expect(pending).rejects.toThrow();
    expect(rpc.closed).toBe(true);
  });
});

describe('knownMethods', () => {
  it('reads the method list from the tool’s unknown-variant error', () => {
    const set = knownMethods(
      'unknown variant `complot/listMethods`, expected one of `initialize`, `thread/start`, `turn/steer`',
    );
    expect(set && [...set]).toEqual(['initialize', 'thread/start', 'turn/steer']);
    expect(knownMethods('missing field `cwd`')).toBeNull();
  });
});

describe('windowLabel', () => {
  it('names the windows the tool reports by their length', () => {
    expect(windowLabel(300)).toBe('5h');
    expect(windowLabel(1440)).toBe('Daily');
    expect(windowLabel(10080)).toBe('Weekly');
    expect(windowLabel(43200)).toBe('Monthly credits');
    expect(windowLabel(45)).toBe('45m');
    expect(windowLabel(null)).toBe('');
  });
});

function snapshot(partial: Partial<RateLimitSnapshot>): RateLimitSnapshot {
  return {
    limitId: null,
    limitName: null,
    primary: null,
    secondary: null,
    planType: null,
    rateLimitReachedType: null,
    spendControlReached: null,
    ...partial,
  };
}

describe('LimitsStore', () => {
  it('merges a sparse update into the last full read without losing window lengths', () => {
    const store = new LimitsStore();
    store.applyRead({
      rateLimits: snapshot({
        limitId: 'codex',
        primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1000 },
        secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 9000 },
        planType: 'plus',
      }),
      rateLimitsByLimitId: null,
      ordinaryUsageAllowed: true,
    });
    expect(store.hasFullRead).toBe(true);
    store.applyUpdate(
      snapshot({
        limitId: 'codex',
        primary: { usedPercent: 85, windowDurationMins: null, resetsAt: null },
      }),
    );
    const limits = store.toLimits('a***@***');
    expect(limits.windows).toEqual([
      { id: 'primary', label: '5h', usedPercent: 85, resetsAt: 1_000_000, durationMs: 18_000_000 },
      {
        id: 'secondary',
        label: 'Weekly',
        usedPercent: 40,
        resetsAt: 9_000_000,
        durationMs: 604_800_000,
      },
    ]);
    expect(limits.state).toBe('warning');
  });

  it('reads the recorded free-plan answer as one monthly window', () => {
    const read = loadFixture('one-word').find(
      (entry) =>
        entry.dir === 'in' &&
        (entry.msg.result as { rateLimits?: unknown } | undefined)?.rateLimits !== undefined,
    );
    const store = new LimitsStore();
    store.applyRead(read?.msg.result as Parameters<LimitsStore['applyRead']>[0]);
    const limits = store.toLimits(null);
    expect(limits.windows.map((window) => window.label)).toEqual(['Monthly credits']);
    expect(limits.state).toBe('ok');
  });

  it('reports the reset of the window that is full', () => {
    const store = new LimitsStore();
    store.applyUpdate(
      snapshot({
        primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 50 },
        secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: 900 },
        rateLimitReachedType: 'primary',
      }),
    );
    expect(store.reachedResetAt()).toBe(50_000);
    expect(store.toLimits(null).state).toBe('reached');
  });
});

describe('tool items', () => {
  it('maps a recorded declined command to a denied tool call', () => {
    const recorded = loadFixture('approval').find(
      (entry) =>
        entry.msg.method === 'item/completed' &&
        (entry.msg.params as { item?: { status?: string } }).item?.status === 'declined',
    );
    const params = recorded?.msg.params as { item: unknown } | undefined;
    const item = readItem(params?.item);
    expect(item?.type).toBe('commandExecution');
    if (!item) return;
    const [event] = toolsFromItem(item, { startedAt: 1, endedAt: 2 }, null);
    expect(event?.tool).toMatchObject({
      name: 'commandExecution',
      category: 'command',
      status: 'denied',
      detail: { type: 'command', exitCode: null },
    });
  });

  it('counts the lines of a unified diff and of a new file', () => {
    const diff = [
      '--- a/x.ts',
      '+++ b/x.ts',
      '@@ -1,2 +1,2 @@',
      ' keep',
      '-old',
      '+new',
      '+more',
      '',
    ].join('\n');
    expect(changeStats({ path: 'x.ts', kind: { type: 'update', move_path: null }, diff })).toEqual({
      added: 2,
      removed: 1,
      patch: diff,
    });
    expect(changeStats({ path: 'n.txt', kind: { type: 'add' }, diff: 'one\ntwo\n' }).added).toBe(2);
  });

  it('writes a new or deleted file, sent whole, as a hunk a diff can draw', () => {
    // The tool sends the file's text, not a patch: drawn as it was, the diff well stood empty.
    expect(changeStats({ path: 'n.txt', kind: { type: 'add' }, diff: 'one\ntwo\n' })).toEqual({
      added: 2,
      removed: 0,
      patch: '@@ -0,0 +1,2 @@\n+one\n+two\n',
    });
    expect(changeStats({ path: 'd.txt', kind: { type: 'delete' }, diff: 'x\ny\n' })).toEqual({
      added: 0,
      removed: 2,
      patch: '@@ -1,2 +0,0 @@\n-x\n-y\n',
    });
  });

  it('gives each file of a change its own tool call with its line counts', () => {
    const item = readItem({
      type: 'fileChange',
      id: 'item-1',
      status: 'completed',
      changes: [
        { path: 'C:\\work\\project\\a.txt', kind: { type: 'add' }, diff: 'hello\n' },
        { path: 'C:\\work\\project\\b.txt', kind: { type: 'delete' }, diff: 'x\ny\n' },
      ],
    });
    if (!item) throw new Error('not read');
    const events = toolsFromItem(item, { startedAt: 1, endedAt: 2 }, null);
    expect(events.map((event) => event.id)).toEqual([
      'item-1:C:\\work\\project\\a.txt',
      'item-1:C:\\work\\project\\b.txt',
    ]);
    expect(events.map((event) => event.tool.category)).toEqual(['edit', 'edit']);
    expect(events[0]?.tool.detail).toMatchObject({ type: 'edit', added: 1, removed: 0 });
    expect(events[1]?.tool.detail).toMatchObject({ type: 'edit', added: 0, removed: 2 });
  });

  it('places a call to the app’s browser server under browser, by its prefixed name', () => {
    const read = (server: string) => {
      const item = readItem({
        type: 'mcpToolCall',
        id: 'item-9',
        server,
        tool: 'navigate',
        status: 'completed',
        arguments: { url: 'http://127.0.0.1/' },
        result: { content: [{ type: 'text', text: 'opened' }] },
        error: null,
      });
      if (!item) throw new Error('not read');
      return toolsFromItem(item, { startedAt: 1, endedAt: 2 }, null)[0]?.tool;
    };
    expect(read('complot-browser')).toMatchObject({
      category: 'browser',
      title: 'complot-browser/navigate',
    });
    // A person's own server that happens to be called `browser` is not the app's.
    expect(read('browser')?.category).toBe('other');
  });

  it('keeps only the tail of a long output', () => {
    const tail = new OutputTail();
    tail.append('a'.repeat(70 * 1024));
    tail.append('end');
    expect(tail.truncated).toBe(true);
    expect(tail.value.endsWith('end')).toBe(true);
    expect(tail.value.length).toBeLessThanOrEqual(64 * 1024);
  });
});

const COMMAND: CommandApprovalParams = {
  threadId: 't',
  turnId: 'u',
  itemId: 'i',
  command: 'Remove-Item x.txt',
  cwd: 'C:\\work\\project',
};

describe('requests', () => {
  it('falls back to every decision when the tool does not list them', () => {
    const mapped = commandApproval('t:1', COMMAND, stringsFor('en'));
    expect(mapped.request.choices.map((choice) => [choice.id, choice.role])).toEqual([
      ['accept', 'allow'],
      ['acceptForSession', 'allowAlways'],
      ['decline', 'deny'],
      ['cancel', 'other'],
    ]);
    // The card's verbs are the app's, the same for every tool; the scope is the tool's.
    expect(mapped.request.choices.map((choice) => choice.label)).toEqual([
      'Allow',
      'Allow for this session',
      'Deny',
      'Deny and stop',
    ]);
    expect(mapped.reply(choose('acceptForSession'))).toEqual({ decision: 'acceptForSession' });
    expect(mapped.reply({ choiceId: null, text: null, picks: {} })).toEqual({
      decision: 'decline',
    });
  });

  it('sends a listed amendment back exactly as the tool proposed it', () => {
    const amendment = {
      acceptWithExecpolicyAmendment: { execpolicy_amendment: ['git', 'status'] },
    };
    const mapped = commandApproval(
      't:2',
      { ...COMMAND, availableDecisions: ['accept', amendment, 'cancel'] },
      stringsFor('en'),
    );
    expect(mapped.request.choices[1]?.label).toBe('Always allow git status');
    expect(mapped.request.choices.map((choice) => choice.id)).toEqual([
      'accept',
      'acceptWithExecpolicyAmendment',
      'cancel',
    ]);
    expect(mapped.reply(choose('acceptWithExecpolicyAmendment'))).toEqual({ decision: amendment });
    // A decision the tool did not offer is never sent; refusing falls back to cancel.
    expect(mapped.reply(choose('acceptForSession'))).toEqual({ decision: 'cancel' });
    expect(mapped.cancelled()).toEqual({ decision: 'cancel' });
  });

  it('answers file changes and permission requests in the tool’s shapes', () => {
    const files = fileChangeApproval(
      't:3',
      { threadId: 't', turnId: 'u', itemId: 'i' },
      null,
      ['a.txt'],
      stringsFor('en'),
    );
    expect(files.request.title).toBe('a.txt');
    // Its shape with whole paths, as a thread draws it: the title lists them and holds the
    // detail's path, so the card says each once, written from the thread's folder.
    const whole = fileChangeApproval(
      't:5',
      { threadId: 't', turnId: 'u', itemId: 'i' },
      { type: 'edit', path: 'C:\\work\\project\\src\\a.ts', added: 1, removed: 0, patch: null },
      ['C:\\work\\project\\src\\a.ts', 'C:\\work\\project\\b.md'],
      stringsFor('en'),
    );
    expect(whole.request.title).toContain('C:\\work\\project\\src\\a.ts');
    expect(pathsFromFolder(whole.request.title, 'C:\\work\\project')).toBe('src\\a.ts, b.md');
    expect(files.reply(choose('accept'))).toEqual({ decision: 'accept' });

    const permissions = permissionsApproval(
      't:4',
      {
        threadId: 't',
        turnId: 'u',
        itemId: 'i',
        cwd: 'C:\\work\\project',
        reason: null,
        permissions: { network: { enabled: true }, fileSystem: null },
      },
      stringsFor('en'),
    );
    expect(permissions.reply(choose('session'))).toEqual({
      permissions: { network: { enabled: true } },
      scope: 'session',
    });
    expect(permissions.reply(choose('decline'))).toEqual({ permissions: {}, scope: 'turn' });
  });

  it('turns the tool’s questions into questions and the picks into its answer shape', () => {
    const mapped = userInput('t:5', {
      threadId: 't',
      turnId: 'u',
      itemId: 'i',
      questions: [
        {
          id: 'q1',
          header: 'Database',
          question: 'Which one?',
          isOther: true,
          isSecret: false,
          options: [
            { label: 'SQLite', description: 'File based' },
            { label: 'Postgres', description: '' },
          ],
        },
      ],
    });
    expect(mapped.request.questions[0]).toMatchObject({
      prompt: 'Database\nWhich one?',
      allowText: true,
      options: [
        { id: 'SQLite', label: 'SQLite', hint: 'File based' },
        { id: 'Postgres', label: 'Postgres', hint: null },
      ],
    });
    expect(mapped.reply({ choiceId: null, text: null, picks: { q1: ['SQLite'] } })).toEqual({
      answers: { q1: { answers: ['SQLite'] } },
    });
    expect(mapped.reply({ choiceId: null, text: 'DuckDB', picks: {} })).toEqual({
      answers: { q1: { answers: ['DuckDB'] } },
    });
  });

  it('fills a tool server’s form from the picks, typed by its schema', () => {
    const mapped = elicitation(
      't:6',
      {
        threadId: 't',
        turnId: 'u',
        serverName: 'notes',
        mode: 'form',
        message: 'Confirm',
        requestedSchema: {
          properties: {
            count: { type: 'integer', title: 'How many?' },
            sure: { type: 'boolean' },
          },
        },
      },
      stringsFor('en'),
    );
    expect(mapped.request.questions.map((question) => question.id)).toEqual(['count', 'sure']);
    expect(
      mapped.reply({ choiceId: 'accept', text: null, picks: { count: ['3'], sure: ['true'] } }),
    ).toEqual({ action: 'accept', content: { count: 3, sure: true }, _meta: null });
    expect(mapped.reply(choose('decline'))).toEqual({
      action: 'decline',
      content: null,
      _meta: null,
    });
  });
});

describe('one-shot writing', () => {
  it('runs the tool ephemeral, read-only, without the person’s config, hooks or tools', () => {
    const args = execArgs({ schema: 's.json', output: 'o.txt' }, 'gpt-6-luna', 'low');
    for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--json']) {
      expect(args).toContain(flag);
    }
    expect(args.join(' ')).toContain('--sandbox read-only');
    expect(args.join(' ')).toContain('features.hooks=false');
    expect(args.join(' ')).toContain('--model gpt-6-luna');
    expect(args.at(-1)).toBe('-');
  });

  it('reads the structured answer and the tool’s own error', () => {
    expect(parseResult('threadTitle', '{"title":" Add dark mode ","body":"x"}')).toEqual({
      title: 'Add dark mode',
      body: '',
    });
    expect(parseResult('branchName', '{"title":"Add Dark Mode!","body":""}')?.title).toBe(
      'add-dark-mode',
    );
    expect(parseResult('threadTitle', 'not json')).toBeNull();
    expect(
      execError('{"type":"thread.started"}\n{"type":"turn.failed","error":{"message":"quota"}}\n'),
    ).toBe('quota');
  });
});

describe('sanitizing recordings', () => {
  it('masks emails, tokens, identifying fields, folders and the person’s configuration', () => {
    expect(maskSecrets('mail a.person@example.com key sk-abcdefghijklmnop')).toBe(
      'mail a***@*** key sk-***',
    );
    const sanitizer = new WireSanitizer(
      { replace: [['C:\\Users\\Someone', 'C:\\Users\\person']] },
      new Set(),
    );
    sanitizer.message(1, 'out', { id: 4, method: 'config/read', params: {} });
    const config = sanitizer.message(1, 'in', {
      id: 4,
      result: { config: { model: 'm', model_reasoning_effort: 'low', projects: { x: 1 } } },
    });
    expect(config).toEqual({
      id: 4,
      result: { config: { model: 'm', model_reasoning_effort: 'low' }, origins: {}, layers: null },
    });
    const account = sanitizer.message(1, 'in', {
      id: 5,
      result: { account: { email: 'a@b.co', planType: 'free' }, path: 'c:/users/someone/x' },
    });
    expect(account).toEqual({
      id: 5,
      result: { account: { email: 'masked', planType: 'free' }, path: 'C:\\Users\\person/x' },
    });
  });

  it('left no identifying detail in the committed recordings', () => {
    for (const name of ['one-word', 'approval', 'resume', 'interrupt', 'steer', 'image', 'fork']) {
      const text = JSON.stringify(loadFixture(name));
      expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      expect(text).not.toMatch(/AppData|scratchpad/i);
      expect(text).not.toMatch(/"(projects|mcp_servers|plugins|shell_environment_policy)"/);
    }
  });
});
