/**
 * The shared Agent Client Protocol client: wire, diffs, tool calls, turn
 * streaming, prompt content, fixture sanitizing, and a whole session against
 * a scripted agent (the request path every ACP driver relies on).
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DriverEvent } from '../../driver.ts';
import { recorder } from '../contract.test-suite.ts';
import { AttachmentError, promptBlocks } from './content.ts';
import { lineDiff } from './diff.ts';
import { type LineTransport, lineSplitter, RpcFailure, RpcPeer } from './jsonrpc.ts';
import { type Recorded, replay } from './replay.ts';
import { maskSecrets, replacePaths, sanitizeMessage } from './sanitize.ts';
import { type AcpHooks, AcpSession, type AcpSessionHandle } from './session.ts';
import { acpWords } from './strings.ts';
import { denyTool, toToolCall } from './tools.ts';
import { TurnStream } from './turn.ts';

const quiet = { debug: () => undefined, warn: () => undefined };
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function pipe(): { transport: LineTransport; sent: string[]; feed(line: string): void } {
  const listeners: ((line: string) => void)[] = [];
  const sent: string[] = [];
  return {
    sent,
    feed: (line) => {
      for (const listener of listeners) listener(line);
    },
    transport: {
      write: (line) => sent.push(line),
      onLine: (listener) => listeners.push(listener),
      onClose: () => undefined,
      end: () => undefined,
    },
  };
}

describe('json-rpc peer', () => {
  it('pairs replies with requests, fails on errors and ignores replies nobody asked for', async () => {
    const wire = pipe();
    const peer = new RpcPeer(
      wire.transport,
      { onNotification: () => undefined, onRequest: async () => ({}) },
      quiet,
    );
    const asked = peer.request<{ ok: boolean }>('a', {});
    const failed = peer.request('b', {});
    const [first, second] = wire.sent.map((line) => JSON.parse(line) as { id: number });
    wire.feed(JSON.stringify({ jsonrpc: '2.0', id: 'skills-reload', result: {} }));
    wire.feed(JSON.stringify({ jsonrpc: '2.0', id: first?.id, result: { ok: true } }));
    wire.feed(
      JSON.stringify({ jsonrpc: '2.0', id: second?.id, error: { code: -32000, message: 'auth' } }),
    );
    await expect(asked).resolves.toEqual({ ok: true });
    await expect(failed).rejects.toBeInstanceOf(RpcFailure);
  });

  it('answers the agent with what the handler returns', async () => {
    const wire = pipe();
    new RpcPeer(
      wire.transport,
      { onNotification: () => undefined, onRequest: async (method) => ({ method }) },
      quiet,
    );
    wire.feed(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'x/y', params: {} }));
    await new Promise((resolve) => setImmediate(resolve));
    expect(JSON.parse(wire.sent[0] ?? '{}')).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: { method: 'x/y' },
    });
  });

  it('splits lines across chunks', () => {
    const lines: string[] = [];
    const split = lineSplitter(
      (line) => lines.push(line),
      () => undefined,
    );
    split('{"a":1}\n{"b"');
    split(':2}\r\n\n');
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });
});

describe('line diff', () => {
  it('counts added and removed lines and writes a unified patch', () => {
    const diff = lineDiff('a.txt', 'one\ntwo\nthree\n', 'one\nTWO\nthree\nfour\n');
    expect(diff).toMatchObject({ added: 2, removed: 1 });
    expect(diff.patch).toContain('-two');
    expect(diff.patch).toContain('+TWO');
    expect(lineDiff('new.txt', null, 'a\nb\n')).toMatchObject({ added: 2, removed: 0 });
  });
});

describe('tool calls', () => {
  it('merges updates, keeps a command and its output, and keeps a refusal', () => {
    const first = toToolCall(
      { toolCallId: 't', title: 'Run', kind: 'execute', rawInput: { command: 'echo hi' } },
      null,
      {},
      1,
    );
    expect(first.call).toMatchObject({ category: 'command', status: 'running' });
    const done = toToolCall(
      {
        toolCallId: 't',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'hi' } }],
      },
      first,
      {},
      2,
    );
    expect(done.call).toMatchObject({ status: 'done', endedAt: 2 });
    expect(done.call.detail).toMatchObject({ type: 'command', command: 'echo hi', output: 'hi' });
    const refused = denyTool(first, 3);
    const later = toToolCall({ toolCallId: 't', status: 'failed' }, refused, {}, 4);
    expect(later.call.status).toBe('denied');
  });

  it('turns a diff into an edit with counts', () => {
    const state = toToolCall(
      {
        toolCallId: 'e',
        kind: 'edit',
        title: 'Edit a.txt',
        content: [{ type: 'diff', path: 'a.txt', oldText: 'x\n', newText: 'y\n' }],
      },
      null,
      {},
      1,
    );
    expect(state.call.detail).toMatchObject({ type: 'edit', path: 'a.txt', added: 1, removed: 1 });
  });
});

describe('turn stream', () => {
  it('opens and closes text and reasoning blocks around tool calls', () => {
    const events: DriverEvent[] = [];
    const stream = new TurnStream(
      'n:1',
      (event) => events.push(event),
      {},
      () => 0,
    );
    stream.update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } });
    stream.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'a' } });
    stream.update({ sessionUpdate: 'tool_call', toolCallId: 'x', title: 'Read', kind: 'read' });
    stream.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'b' } });
    stream.finish('completed');
    expect(events.map((event) => event.type)).toEqual([
      'reasoning',
      'reasoningDone',
      'text',
      'textDone',
      'tool',
      'text',
      'textDone',
      'tool',
    ]);
    const finished = events.at(-1);
    expect(finished?.type === 'tool' && finished.tool.status).toBe('done');
  });
});

describe('prompt content', () => {
  const words = acpWords('Tool', 'en');

  it('sends pictures only to an agent that takes them, and refuses other types', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-acp-content-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const png = join(dir, 'a.png');
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const input = {
      text: 'look',
      attachments: [{ kind: 'image', path: png, name: 'a.png' }],
    } as const;
    const withImages = await promptBlocks(input, { images: true, words });
    expect(withImages[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    const without = await promptBlocks(input, { images: false, words });
    expect(without[1]).toMatchObject({ type: 'resource_link', name: 'a.png' });
    const bmp = join(dir, 'a.bmp');
    writeFileSync(bmp, 'x');
    await expect(
      promptBlocks(
        { text: '', attachments: [{ kind: 'image', path: bmp, name: 'a.bmp' }] },
        { images: true, words },
      ),
    ).rejects.toBeInstanceOf(AttachmentError);
  });
});

describe('fixture sanitizing', () => {
  it('masks secrets, account names as whole words, and drops what describes the person', () => {
    expect(maskSecrets('mail jane@example.org with Bearer abcdefghijkl')).toBe(
      'mail j***@*** with Bearer ***',
    );
    const paths = {
      replace: [['C:\\Users\\Ann', 'C:\\Users\\person'] as const],
      words: [['Ann', 'person'] as const],
    };
    expect(replacePaths('C:/Users/Ann/x Ann ask_user_question Annex', paths)).toBe(
      'C:\\Users\\person/x person ask_user_question Annex',
    );
    const rules = {
      paths,
      identifying: new Set(['email']),
      personal: new Set(['servers']),
      droppedMethods: new Set(['_x/announce']),
    };
    expect(sanitizeMessage({ method: '_x/announce', params: {} }, rules)).toBeNull();
    expect(sanitizeMessage({ params: { email: 'a@b.co', servers: ['s'], ok: 1 } }, rules)).toEqual({
      params: { email: 'masked', servers: [], ok: 1 },
    });
  });
});

// ------------------------------------------------------------ a whole session

const SESSION = 's-1';
const TOOL_CALL = {
  toolCallId: 'call-1',
  title: 'echo hi',
  kind: 'execute',
  rawInput: { command: 'echo hi' },
};

/** An agent that asks before running a command, then reports the outcome. */
function askingAgent(outcome: 'selected' | 'cancelled'): Recorded[] {
  const update = (body: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId: SESSION, update: body },
  });
  const lines: [Recorded['dir'], Record<string, unknown>][] = [
    ['out', { jsonrpc: '2.0', id: 1, method: 'initialize' }],
    ['in', { jsonrpc: '2.0', id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }],
    ['out', { jsonrpc: '2.0', id: 2, method: 'session/new' }],
    ['in', { jsonrpc: '2.0', id: 2, result: { sessionId: SESSION } }],
    ['out', { jsonrpc: '2.0', id: 3, method: 'session/prompt' }],
    ['in', update({ sessionUpdate: 'tool_call', ...TOOL_CALL, status: 'pending' })],
    [
      'in',
      {
        jsonrpc: '2.0',
        id: 'perm-1',
        method: 'session/request_permission',
        params: {
          sessionId: SESSION,
          toolCall: TOOL_CALL,
          options: [
            { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
            { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
            { optionId: 'no', name: 'Reject', kind: 'reject_once' },
          ],
        },
      },
    ],
    ['out', { jsonrpc: '2.0', id: 'perm-1' }],
    [
      'in',
      update({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call-1',
        status: outcome === 'selected' ? 'completed' : 'failed',
      }),
    ],
    [
      'in',
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } }),
    ],
    ['in', { jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn' } }],
  ];
  return lines.map(([dir, msg]) => ({ conn: 1, dir, msg }));
}

async function openScripted(
  script: Recorded[],
  answer: string | null,
  silence?: { noticeMs: number; endMs: number; graceMs: number },
  hooks: Omit<AcpHooks, 'configIds'> = {},
) {
  const played = replay(script);
  const rec = recorder('C:\\work\\project');
  const options = rec.options({
    onRequest: async (request) => {
      rec.requests.push(request);
      return { choiceId: answer, text: null, picks: {} };
    },
  });
  const session = await AcpSession.open({
    launch: { path: 'agent.exe', args: [], cwd: 'C:\\work\\project', env: {} },
    start: played.start,
    hooks: { configIds: {}, ...hooks },
    words: () => acpWords('Tool', 'en'),
    session: options,
    clientVersion: '0.0.0-test',
    graceMs: 0,
    log: quiet,
    ...(silence === undefined ? {} : { silence }),
  });
  cleanup.push(() => session.close());
  return { session, rec, played };
}

describe('acp session against a scripted agent', () => {
  it("offers the agent's own choices, and Esc picks its first reject", async () => {
    const { session, rec, played } = await openScripted(askingAgent('selected'), 'yes');
    await session.send({ text: 'run it', attachments: [] });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    const [request] = rec.requests;
    expect(request?.choices).toEqual([
      { id: 'yes', label: 'Allow', role: 'allow' },
      { id: 'always', label: 'Always allow', role: 'allowAlways' },
      { id: 'no', label: 'Reject', role: 'deny', dismisses: true },
    ]);
    const reply = played.processes[0]?.written.find((message) => message.id === 'perm-1');
    expect(reply?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });
    expect(played.processes[0]?.unexpected).toEqual([]);
  });

  it('marks the call denied when the person refuses', async () => {
    const { session, rec, played } = await openScripted(askingAgent('cancelled'), 'no');
    await session.send({ text: 'run it', attachments: [] });
    await rec.next('turnEnded');
    const reply = played.processes[0]?.written.find((message) => message.id === 'perm-1');
    expect(reply?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } });
    const tools = rec.events.flatMap((event) => (event.type === 'tool' ? [event.id] : []));
    // The request names its call, so the engine can tell the person refused it.
    expect(rec.requests[0]).toMatchObject({ toolId: tools.at(-1) });
    const calls = rec.events.flatMap((event) => (event.type === 'tool' ? [event.tool] : []));
    expect(calls.at(-1)?.status).toBe('denied');
    // The driver does not say who refused: the engine knows the answer.
    expect(calls.at(-1)?.deniedBy).toBeUndefined();
  });

  it('answers cancelled when the request goes unanswered', async () => {
    const { session, rec, played } = await openScripted(askingAgent('cancelled'), null);
    await session.send({ text: 'run it', attachments: [] });
    await rec.next('turnEnded');
    const reply = played.processes[0]?.written.find((message) => message.id === 'perm-1');
    expect(reply?.result).toEqual({ outcome: { outcome: 'cancelled' } });
  });
});

describe('the agent’s own commands', () => {
  const update = (body: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId: SESSION, update: body },
  });

  it('reports each list the agent sends, as it wrote it, and a later one replaces it', async () => {
    const lines: [Recorded['dir'], Record<string, unknown>][] = [
      ['out', { jsonrpc: '2.0', id: 1, method: 'initialize' }],
      ['in', { jsonrpc: '2.0', id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }],
      ['out', { jsonrpc: '2.0', id: 2, method: 'session/new' }],
      ['in', { jsonrpc: '2.0', id: 2, result: { sessionId: SESSION } }],
      [
        'in',
        update({
          sessionUpdate: 'available_commands_update',
          availableCommands: [
            { name: 'review', description: 'Review the changes', input: { hint: 'path' } },
            { name: 'init', description: '' },
            { name: 42, description: 'not a name' },
            'not an entry',
          ],
        }),
      ],
      ['out', { jsonrpc: '2.0', id: 3, method: 'session/prompt' }],
      [
        'in',
        update({
          sessionUpdate: 'available_commands_update',
          availableCommands: [{ name: 'review', description: 'Review the changes' }],
        }),
      ],
      ['in', update({ sessionUpdate: 'available_commands_update', availableCommands: 'none' })],
      ['in', { jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn' } }],
    ];
    const { session, rec } = await openScripted(
      lines.map(([dir, msg]) => ({ conn: 1, dir, msg })),
      null,
    );
    await session.send({ text: 'hi', attachments: [] });
    await rec.next('turnEnded');
    const lists = rec.events.flatMap((event) =>
      event.type === 'commands' ? [event.commands] : [],
    );
    expect(lists).toEqual([
      [
        { name: 'review', description: 'Review the changes' },
        { name: 'init', description: null },
      ],
      [{ name: 'review', description: 'Review the changes' }],
    ]);
  });
});

describe('the standalone harnesses', () => {
  // Node runs them from source: every import they reach must name its file in full.
  it.each(['opencode', 'grok', 'cursor'])(
    '%s starts, and refuses a command it does not know',
    async (tool) => {
      const { execFile } = await import('node:child_process');
      const script = join(import.meta.dirname, '..', tool, 'harness.ts');
      const ran = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
        execFile(
          process.execPath,
          [script, 'nothing'],
          { windowsHide: true, timeout: 60_000 },
          (error, _out, stderr) =>
            resolve({
              code: error === null ? 0 : ((error as { code?: number }).code ?? null),
              stderr,
            }),
        );
      });
      expect(ran.stderr).toContain('Unknown command nothing');
      expect(ran.stderr).toContain('[process] started none');
      expect(ran.code).toBe(2);
    },
  );
});

describe('a turn with no sign of life', () => {
  const update = (body: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId: SESSION, update: body },
  });
  /** An agent that takes the prompt, says `then`, and nothing more until it is cancelled. */
  function silentAgent(then: (Record<string, unknown> | string)[] = []): Recorded[] {
    const lines: [Recorded['dir'], Record<string, unknown>][] = [
      ['out', { jsonrpc: '2.0', id: 1, method: 'initialize' }],
      ['in', { jsonrpc: '2.0', id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }],
      ['out', { jsonrpc: '2.0', id: 2, method: 'session/new' }],
      ['in', { jsonrpc: '2.0', id: 2, result: { sessionId: SESSION } }],
      ['out', { jsonrpc: '2.0', id: 3, method: 'session/prompt' }],
    ];
    const tail: [Recorded['dir'], Record<string, unknown>][] = [
      ['out', { jsonrpc: '2.0', method: 'session/cancel' }],
      ['in', { jsonrpc: '2.0', id: 3, result: { stopReason: 'cancelled' } }],
    ];
    // A string is a line on the error stream.
    const said = then.map(
      (msg): Recorded =>
        typeof msg === 'string'
          ? { conn: 1, dir: 'err', msg: {}, line: msg }
          : { conn: 1, dir: 'in', msg },
    );
    const at = (dir: Recorded['dir'], msg: Record<string, unknown>): Recorded => ({
      conn: 1,
      dir,
      msg,
    });
    return [
      ...lines.map(([dir, msg]) => at(dir, msg)),
      ...said,
      ...tail.map(([dir, msg]) => at(dir, msg)),
    ];
  }
  // The real times are 90 s, 5 min and 20 s (`silence.ts`); a test switch shortens them too.
  const FAST = { noticeMs: 40, endMs: 150, graceMs: 200 };
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const notices = (events: readonly DriverEvent[]) => events.filter((e) => e.type === 'notice');

  it('says so in one quiet line, and a watched turn goes on waiting', async () => {
    const { session, rec } = await openScripted(silentAgent(), null, FAST);
    await session.send({ text: 'hi', attachments: [] });
    expect(await rec.next('notice')).toEqual({
      type: 'notice',
      level: 'info',
      code: 'silent',
      text: 'Tool has said nothing for 1 second',
      resetsAt: null,
    });
    await pause(FAST.endMs * 2);
    expect(notices(rec.events)).toHaveLength(1);
    expect(rec.events.some((event) => event.type === 'turnEnded')).toBe(false);
    // The person has Stop.
    await session.interrupt();
    expect(await rec.next('turnEnded')).toMatchObject({ status: 'interrupted' });
  });

  it('ends a turn nobody watches as failed with that reason, and cancels it on the tool', async () => {
    const { session, rec, played } = await openScripted(silentAgent(), null, FAST);
    await session.send({ text: 'hi', attachments: [], unattended: true });
    expect(await rec.next('turnEnded')).toEqual({
      type: 'turnEnded',
      status: 'failed',
      model: null,
      error: 'Tool said nothing for 1 second',
    });
    const written = played.processes[0]?.written ?? [];
    expect(written.filter((message) => message.method === 'session/cancel')).toHaveLength(1);
    expect(notices(rec.events).map((notice) => notice.type === 'notice' && notice.code)).toEqual([
      'silent',
    ]);
  });

  it('never counts a tool call in flight as silence', async () => {
    const running = update({
      sessionUpdate: 'tool_call',
      toolCallId: 'call-1',
      title: 'npm run build',
      kind: 'execute',
      status: 'in_progress',
    });
    const { session, rec } = await openScripted(silentAgent([running]), null, FAST);
    await session.send({ text: 'build it', attachments: [], unattended: true });
    await rec.next('tool');
    await pause(FAST.endMs * 2);
    expect(notices(rec.events)).toEqual([]);
    expect(rec.events.some((event) => event.type === 'turnEnded')).toBe(false);
    await session.interrupt();
    expect(await rec.next('turnEnded')).toMatchObject({ status: 'interrupted' });
  });

  /** A tool that says each error-stream line is a refusal, in those words. */
  const refusing = (seen: { handle: AcpSessionHandle | null }): Omit<AcpHooks, 'configIds'> => ({
    stderr: (line, handle) => {
      seen.handle = handle;
      handle.refuse(line, null);
    },
  });

  it('ends a refused turn after the grace from the first word, a second one notwithstanding', async () => {
    const seen: { handle: AcpSessionHandle | null } = { handle: null };
    const { session, rec, played } = await openScripted(
      silentAgent(['Rate limit exceeded.']),
      null,
      FAST,
      refusing(seen),
    );
    const sent = Date.now();
    await session.send({ text: 'hi', attachments: [] });
    await pause(FAST.graceMs / 2);
    expect(rec.events.some((event) => event.type === 'turnEnded')).toBe(false);
    seen.handle?.refuse('Something else.', null);
    expect(await rec.next('turnEnded')).toMatchObject({
      status: 'failed',
      error: 'Rate limit exceeded.',
    });
    // Not restarted by the second word: it would have ended a half grace later.
    expect(Date.now() - sent).toBeLessThan(FAST.graceMs * 1.5);
    const written = played.processes[0]?.written ?? [];
    expect(written.filter((message) => message.method === 'session/cancel')).toHaveLength(1);
  });

  it('goes on when the tool does, and a later silence names what it said', async () => {
    const seen: { handle: AcpSessionHandle | null } = { handle: null };
    const going = update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Retrying' },
    });
    const { session, rec } = await openScripted(
      silentAgent(['Rate limit exceeded.', going]),
      null,
      FAST,
      refusing(seen),
    );
    await session.send({ text: 'hi', attachments: [], unattended: true });
    expect(await rec.next('turnEnded')).toEqual({
      type: 'turnEnded',
      status: 'failed',
      model: null,
      error: 'Tool said nothing for 1 second: Rate limit exceeded.',
    });
    expect(notices(rec.events)).toEqual([
      {
        type: 'notice',
        level: 'info',
        code: 'silent',
        text: 'Tool has said nothing for 1 second: Rate limit exceeded.',
        resetsAt: null,
      },
    ]);
  });

  it('reads its times from the test switch only when it is well formed', async () => {
    const { silenceTimes } = await import('./silence.ts');
    expect(silenceTimes({})).toEqual({ noticeMs: 90_000, endMs: 300_000, graceMs: 20_000 });
    // The grace keeps its share of the notice.
    expect(silenceTimes({ COMPLOT_TEST_SILENCE_MS: '1800,4000' })).toEqual({
      noticeMs: 1800,
      endMs: 4000,
      graceMs: 400,
    });
    expect(silenceTimes({ COMPLOT_TEST_SILENCE_MS: '4000,1500' })).toEqual({
      noticeMs: 90_000,
      endMs: 300_000,
      graceMs: 20_000,
    });
    expect(acpWords('OpenCode', 'es').silent(90_000)).toBe(
      'OpenCode no dice nada desde hace 90 segundos',
    );
    expect(acpWords('OpenCode', 'en').silentEnded(300_000)).toBe(
      'OpenCode said nothing for 5 minutes',
    );
  });
});
