/**
 * The driver against recorded conversations with the installed tool (0.172.0):
 * every wire message the driver writes must match the recording, and the
 * events it reports must be what the person saw in the real run.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { CodexDriver } from './index.ts';
import { loadFixture, type Replay } from './replay.ts';
import { SETUP_ELEVATED, SETUP_UNELEVATED } from './session.ts';
import { codexStrings } from './strings.ts';
import { Collector, choose, replayDriver } from './test-support.ts';

let current: { driver: CodexDriver; replay: Replay } | null = null;

function setup(name: string) {
  current = replayDriver(loadFixture(name));
  return current;
}

afterEach(async () => {
  await current?.driver.dispose();
  for (const connection of current?.replay.connections ?? []) {
    expect(connection.unexpected).toEqual([]);
  }
  current = null;
});

function written(replay: Replay, method: string) {
  const all = replay.connections.flatMap((connection) => connection.written);
  return all.filter((message) => message.method === method);
}

describe('codex driver, replayed', () => {
  it('runs a one-word turn with extra instructions in the careful mode', async () => {
    const { driver, replay } = setup('one-word');
    const seen = new Collector();
    const session = await driver.open(
      seen.options({
        controls: { model: 'gpt-6-luna', effort: 'low' },
        instructions: 'Write every reply in uppercase letters.',
      }),
    );
    expect(seen.of('session')[0]?.providerSessionId).toBe('01a244bf-f9fb-78c1-b627-7b476376c78f');

    const [start] = written(replay, 'thread/start');
    expect(start?.params).toMatchObject({
      model: 'gpt-6-luna',
      approvalPolicy: 'untrusted',
      sandbox: 'workspace-write',
      config: { model_reasoning_effort: 'low' },
      developerInstructions: 'Write every reply in uppercase letters.',
    });

    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    await seen.until((event) => event.type === 'turnEnded');

    const [turn] = written(replay, 'turn/start');
    expect(turn?.params).toMatchObject({
      input: [{ type: 'text', text: 'Reply with the single word: ok', text_elements: [] }],
    });
    // Everything the thread already has is not repeated on the turn.
    expect(turn?.params).not.toHaveProperty('model');
    expect(turn?.params).not.toHaveProperty('sandboxPolicy');

    expect(seen.of('turnStarted')).toEqual([{ type: 'turnStarted', model: 'gpt-6-luna' }]);
    const text = seen.of('text');
    expect(text.map((event) => event.delta).join('')).toBe('OK');
    expect(seen.of('textDone')).toEqual([{ type: 'textDone', id: text[0]?.id, text: 'OK' }]);
    expect(seen.of('context')).toEqual([
      { type: 'context', usedTokens: 16113, windowTokens: 258400 },
    ]);
    const limits = seen.of('limits').at(-1)?.limits;
    expect(limits?.state).toBe('ok');
    expect(limits?.windows).toEqual([
      {
        id: 'primary',
        label: 'Monthly credits',
        usedPercent: 0,
        resetsAt: 1799041766000,
        // 43 200 minutes, as the tool counts the window.
        durationMs: 2_592_000_000,
      },
    ]);
    expect(seen.of('turnEnded')).toEqual([
      { type: 'turnEnded', status: 'completed', model: 'gpt-6-luna', error: null },
    ]);

    await session.close();
    expect(seen.events.at(-1)).toEqual({ type: 'closed', error: null });
    expect(replay.connections[1]?.ended).toBe(true);
  });

  it('offers the decisions the tool lists for a command, then relays the answers', async () => {
    const { driver, replay } = setup('approval');
    const seen = new Collector().answer(choose('cancel'), choose('accept'));
    const session = await driver.open(
      seen.options({
        controls: {
          model: 'gpt-6-luna',
          effort: 'low',
          approvalPolicy: 'untrusted',
          sandbox: 'workspace-write',
        },
      }),
    );

    await session.send({ text: 'Run this exact PowerShell command…', attachments: [] });
    await seen.until((event) => event.type === 'turnEnded');

    const [first] = seen.requests;
    expect(first?.type).toBe('approval');
    // The request names the item it is about, as the tool events do.
    const toolIds = seen.of('tool').map((event) => event.id);
    expect(toolIds).toContain((first as { toolId?: string } | undefined)?.toolId);
    expect(first?.title).toContain('Set-Content -Path note.txt -Value hi');
    // Titled by the command the tool parsed out of its shell wrapper, as its own interface
    // shows it: the wrapper quotes the shell's path with every backslash doubled (recorded).
    expect(first?.title).toBe('Set-Content -Path note.txt -Value hi');
    const rows = seen.of('tool').map((event) => event.tool);
    expect(rows.find((tool) => tool.name === 'commandExecution')?.title).toBe(
      'Set-Content -Path note.txt -Value hi',
    );
    // The whole command stays in the detail, as the tool ran it.
    expect(first?.detail).toMatchObject({ type: 'command' });
    expect(first?.detail?.type === 'command' && first.detail.command).toContain('powershell.exe');
    expect(first?.detail).toMatchObject({ type: 'command', exitCode: null });
    // Exactly the tool's list, in its order: under `untrusted` it offers no
    // `decline`, so `cancel` is the way to refuse.
    expect(first?.choices.map((choice) => [choice.id, choice.label, choice.role])).toEqual([
      ['accept', 'Allow', 'allow'],
      [
        'acceptWithExecpolicyAmendment',
        'Always allow Set-Content -Path note.txt -Value hi',
        'allowAlways',
      ],
      ['cancel', 'Deny and stop', 'deny'],
    ]);
    const replies = replay.connections[1]?.written.filter(
      (message) => message.method === undefined,
    );
    expect(replies?.[0]).toEqual({ id: 0, result: { decision: 'cancel' } });
    // The recorded run answered `decline` (which the tool took although it did
    // not list it), so the rest of this turn replays a declined command.

    const ended = seen.of('turnEnded').length;
    await session.send({ text: 'Run that exact command again now.', attachments: [] });
    await seen.until(() => seen.of('turnEnded').length > ended, 4_000);

    const answers = replay.connections[1]?.written.filter(
      (message) => message.method === undefined,
    );
    expect(answers?.[1]).toEqual({ id: 1, result: { decision: 'accept' } });
    // The tool accepted the decision; its own sandbox then failed to start the command.
    const failed = seen.of('tool').at(-1)?.tool;
    expect(failed?.status).toBe('failed');
    expect(failed?.detail).toMatchObject({
      type: 'command',
      exitCode: -1,
      output: expect.stringContaining('orchestrator_helper_launch_canceled'),
    });
    expect(failed?.endedAt).toBeGreaterThan(failed?.startedAt ?? 0);
    await session.close();
  });

  it('interrupts a running turn and closes the open text', async () => {
    const { driver, replay } = setup('interrupt');
    // Codex reported its sandbox as `updateRequired` when this was recorded.
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({ controls: { model: 'gpt-6-luna', effort: 'low', sandbox: 'read-only' } }),
    );
    await session.send({ text: 'Count from 1 to 200.', attachments: [] });
    await seen.until((event) => event.type === 'text');
    await session.interrupt();
    await seen.until((event) => event.type === 'turnEnded');

    const [interrupt] = written(replay, 'turn/interrupt');
    expect(interrupt?.params).toMatchObject({ threadId: '01a244c5-71ff-7870-89e6-67a50ef75f74' });
    const done = seen.of('textDone');
    expect(done).toHaveLength(1);
    expect(done[0]?.text.startsWith('1\n2\n3\n')).toBe(true);
    expect(seen.of('turnEnded')).toEqual([
      { type: 'turnEnded', status: 'interrupted', model: 'gpt-6-luna', error: null },
    ]);
    await session.close();
  });

  it('steers a running turn with a new message', async () => {
    const { driver, replay } = setup('steer');
    // Codex reported its sandbox as `updateRequired` when this was recorded.
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({ controls: { model: 'gpt-6-luna', effort: 'low', sandbox: 'read-only' } }),
    );
    expect(session.steer).toBeTypeOf('function');
    await session.send({ text: 'Count from 1 to 40.', attachments: [] });
    await seen.until((event) => event.type === 'text');
    await session.steer?.({
      text: 'Stop counting. Reply with the single word: steered',
      attachments: [],
    });
    await seen.until((event) => event.type === 'turnEnded');

    const [steer] = written(replay, 'turn/steer');
    const [started] = replay.connections[1]?.written.filter((m) => m.method === 'turn/start') ?? [];
    expect(started).toBeDefined();
    expect(steer?.params).toMatchObject({
      threadId: '01a244c5-a60e-7403-b7f5-7cffadd8b7b8',
      expectedTurnId: expect.any(String),
      input: [{ type: 'text', text: 'Stop counting. Reply with the single word: steered' }],
    });
    const texts = seen.of('textDone').map((event) => event.text);
    expect(texts).toContain('steered');
    expect(seen.of('turnEnded').at(-1)?.status).toBe('completed');
    await session.close();
  });

  it('resumes a conversation of the tool by its id', async () => {
    const { driver, replay } = setup('resume');
    // Codex reported its sandbox as `updateRequired` when this was recorded.
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({
        resume: '01a244bf-f9fb-78c1-b627-7b476376c78f',
        controls: { model: 'gpt-6-luna', effort: 'low', sandbox: 'read-only' },
      }),
    );
    const [resume] = written(replay, 'thread/resume');
    expect(resume?.params).toMatchObject({
      threadId: '01a244bf-f9fb-78c1-b627-7b476376c78f',
      excludeTurns: true,
      sandbox: 'read-only',
    });
    expect(seen.of('session')[0]?.providerSessionId).toBe('01a244bf-f9fb-78c1-b627-7b476376c78f');

    await session.send({
      text: 'Reply with the exact word you replied with before.',
      attachments: [],
    });
    await seen.until((event) => event.type === 'turnEnded');
    expect(seen.of('textDone').at(-1)?.text).toBe('OK');
    // The tool reports the context the resumed conversation already held first.
    expect(seen.of('context')[0]).toEqual({
      type: 'context',
      usedTokens: 16113,
      windowTokens: 258400,
    });
    // What the tool reported about its sandbox reaches the person, in words.
    const sandbox = seen.of('notice').find((notice) => notice.code === 'sandboxNotReady');
    expect(sandbox?.text).toBe(codexStrings.en.sandboxNotReady('updateRequired'));
    expect(sandbox?.text).not.toContain('updateRequired');
    // Codex's way out was offered once, before the first message, and "Not now" let it go.
    expect(seen.requests.map((request) => request.title)).toEqual([
      codexStrings.en.sandboxSetup('updateRequired'),
    ]);
    expect(written(replay, 'windowsSandbox/setupStart')).toEqual([]);
    // Once, after it: what fails without the sandbox, and where the setup comes back.
    const skipped = seen.of('notice').filter((notice) => notice.code === 'sandboxSkipped');
    expect(skipped.map((notice) => [notice.level, notice.text])).toEqual([
      ['warn', codexStrings.en.sandboxSkipped],
    ]);
    await session.close();
  });

  it('forks a conversation into a new one', async () => {
    const { driver, replay } = setup('fork');
    const seen = new Collector();
    const session = await driver.open(
      seen.options({ resume: '01a244bf-f9fb-78c1-b627-7b476376c78f', fork: true }),
    );
    expect(written(replay, 'thread/fork')[0]?.params).toMatchObject({
      threadId: '01a244bf-f9fb-78c1-b627-7b476376c78f',
    });
    expect(seen.of('session')[0]?.providerSessionId).toBe('01a244c6-62bc-7160-b1a9-ce6e006cb412');
    await session.close();
  });

  it('sends a local image with the message', async () => {
    const { driver, replay } = setup('image');
    // Codex reported its sandbox as `updateRequired` when this was recorded.
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({ controls: { model: 'gpt-6-luna', effort: 'low', sandbox: 'read-only' } }),
    );
    await session.send({
      text: 'What is the main color of the attached image? Reply with one word.',
      attachments: [{ kind: 'image', path: 'C:\\work\\project\\red.png', name: 'red.png' }],
    });
    await seen.until((event) => event.type === 'turnEnded');
    expect(written(replay, 'turn/start')[0]?.params).toMatchObject({
      input: [
        {
          type: 'text',
          text: 'What is the main color of the attached image? Reply with one word.',
        },
        { type: 'localImage', path: 'C:\\work\\project\\red.png' },
      ],
    });
    expect(seen.of('textDone').at(-1)?.text).toBe('Red');
    await session.close();
  });
});

/**
 * Codex's own setup of its Windows sandbox, on the `resume` recording (readiness
 * `updateRequired`) with the setup exchange added where Codex would answer it,
 * in the shapes of Codex 0.172.0's app-server protocol
 * (`WindowsSandboxSetupStartParams`, `…StartResponse`, `…SetupCompletedNotification`).
 */
function withSetup(success: boolean, error: string | null = null) {
  const recording = loadFixture('resume');
  const at = recording.findIndex(
    (entry) => entry.dir === 'out' && entry.msg.method === 'windowsSandbox/readiness',
  );
  const conn = recording[at]?.conn ?? 2;
  // After the readiness request and its reply.
  recording.splice(
    at + 2,
    0,
    { conn, dir: 'out', msg: { id: 9001, method: 'windowsSandbox/setupStart', params: {} } },
    { conn, dir: 'in', msg: { id: 9001, result: { started: true } } },
    {
      conn,
      dir: 'in',
      msg: {
        method: 'windowsSandbox/setupCompleted',
        params: { mode: 'unelevated', success, error },
      },
    },
  );
  return recording;
}

describe("codex's windows sandbox", () => {
  const RESUME = {
    resume: '01a244bf-f9fb-78c1-b627-7b476376c78f',
    controls: { model: 'gpt-6-luna', effort: 'low', sandbox: 'read-only' },
  };

  it("offers Codex's own setup, in its words, and runs the kind the person picked", async () => {
    current = replayDriver(withSetup(true));
    const { driver, replay } = current;
    const seen = new Collector().answer(choose('unelevated'));
    const session = await driver.open(seen.options(RESUME));
    await session.send({
      text: 'Reply with the exact word you replied with before.',
      attachments: [],
    });
    await seen.until((event) => event.type === 'turnEnded');
    const [request] = seen.requests;
    expect(request?.choices.map((choice) => [choice.id, choice.label, choice.role])).toEqual([
      ['elevated', SETUP_ELEVATED, 'allow'],
      ['unelevated', SETUP_UNELEVATED, 'other'],
      ['later', codexStrings.en.sandboxLater, 'other'],
    ]);
    // "Not now" is the way out (Esc), not a denial with a note that Codex would never read.
    expect(request?.choices.find((choice) => choice.id === 'later')?.dismisses).toBe(true);
    expect(request?.choices.some((choice) => choice.role === 'deny')).toBe(false);
    expect(written(replay, 'windowsSandbox/setupStart')[0]?.params).toMatchObject({
      mode: 'unelevated',
    });
    const notices = seen.of('notice').map((notice) => [notice.level, notice.code]);
    expect(notices).toContainEqual(['info', 'sandboxReady']);
    // The message went on after the setup, once.
    expect(seen.of('textDone').at(-1)?.text).toBe('OK');
    expect(seen.requests).toHaveLength(1);
    await session.close();
  });

  it('says what Codex reported when its setup failed, and does not ask again', async () => {
    current = replayDriver(withSetup(false, 'The administrator prompt was declined'));
    const { driver } = current;
    const seen = new Collector().answer(choose('unelevated'));
    const session = await driver.open(seen.options(RESUME));
    await session.send({
      text: 'Reply with the exact word you replied with before.',
      attachments: [],
    });
    await seen.until((event) => event.type === 'turnEnded');
    const failed = seen.of('notice').find((notice) => notice.code === 'sandboxSetupFailed');
    expect(failed).toMatchObject({
      level: 'error',
      text: codexStrings.en.sandboxFailed('The administrator prompt was declined'),
    });
    expect(seen.requests).toHaveLength(1);
    await session.close();
  });

  it('offers the setup again in the same session after "Not now", and never runs it itself', async () => {
    current = replayDriver(loadFixture('resume'));
    const { driver, replay } = current;
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(seen.options(RESUME));
    await session.send({
      text: 'Reply with the exact word you replied with before.',
      attachments: [],
    });
    await seen.until((event) => event.type === 'turnEnded');
    expect(seen.requests).toHaveLength(1);

    // The person asks for it again: it is offered before the next message, as the first time.
    expect(await session.offerSetupAgain?.()).toBe(true);
    const again = seen.of('notice').filter((notice) => notice.code === 'sandboxOfferedAgain');
    expect(again.map((notice) => [notice.level, notice.text])).toEqual([
      ['info', codexStrings.en.sandboxAgain],
    ]);
    const sending = session.send({ text: 'Reply with one word.', attachments: [] });
    while (seen.requests.length < 2) await new Promise((resolve) => setImmediate(resolve));
    const [first, second] = seen.requests;
    expect(second?.title).toBe(first?.title);
    expect(second?.choices).toEqual(first?.choices);
    // Stopped while asked: nothing reached Codex, and its setup never started.
    await session.interrupt();
    await sending;
    expect(written(replay, 'windowsSandbox/setupStart')).toEqual([]);
    await session.close();
  });

  it('has nothing to offer again once the sandbox is set up', async () => {
    current = replayDriver(withSetup(true));
    const { driver } = current;
    const seen = new Collector().answer(choose('unelevated'));
    const session = await driver.open(seen.options(RESUME));
    await session.send({
      text: 'Reply with the exact word you replied with before.',
      attachments: [],
    });
    await seen.until((event) => event.type === 'turnEnded');
    expect(await session.offerSetupAgain?.()).toBe(false);
    expect(seen.of('notice').some((notice) => notice.code === 'sandboxOfferedAgain')).toBe(false);
    await session.close();
  });

  it('ends the turn without reaching Codex when stopped while asked', async () => {
    current = replayDriver(loadFixture('resume'));
    const { driver, replay } = current;
    const seen = new Collector();
    const session = await driver.open(seen.options(RESUME));
    const sending = session.send({ text: 'Reply with one word.', attachments: [] });
    while (seen.requests.length === 0) await new Promise((resolve) => setImmediate(resolve));
    await session.interrupt();
    await sending;
    expect(seen.of('turnEnded').at(-1)).toMatchObject({ status: 'interrupted' });
    expect(written(replay, 'turn/start')).toEqual([]);
    await session.close();
  });
});
