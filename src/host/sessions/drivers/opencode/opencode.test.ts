/**
 * The OpenCode driver against recorded conversations with the installed tool
 * (OpenCode 1.19.0, opencode/big-pickle, sanitized). Its model and agent
 * lists come from `models.txt` (trimmed `opencode models --verbose` output)
 * and `agents.txt` (a small `opencode agent list` in the same format).
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pathsFromFolder } from '../../../../shared/paths.ts';
import type { DriverContext, ProviderDriver } from '../../driver.ts';
import type { CommandRunner } from '../acp/process.ts';
import { countProcesses, loadRecording, type Replay, replay } from '../acp/replay.ts';
import { driverContract, recorder } from '../contract.test-suite.ts';
import { carefulRules, parseAgents, parseModels } from './catalog.ts';
import { instructionsEnv, OpenCodeDriver, versionAtLeast } from './index.ts';
import { describeLogLine, isUsageLimit, reasonSentence, streamRefusal } from './refusal.ts';
import { openCodeStrings } from './strings.ts';

const here = (name: string) => join(import.meta.dirname, 'fixtures', name);
const fixture = (name: string) => loadRecording(here(`${name}.jsonl`));
const MODELS = readFileSync(here('models.txt'), 'utf8');
const AGENTS = readFileSync(here('agents.txt'), 'utf8');

/** OpenCode's list commands, as recorded; nothing is started. */
const run: CommandRunner = async (spec) => ({
  code: 0,
  stdout: spec.args[0] === 'models' ? MODELS : spec.args[0] === 'agent' ? AGENTS : '',
  stderr: '',
  timedOut: false,
});

const SCENARIOS = {
  tiny: () => replay(fixture('tiny-resume'), { only: [1, 2] }),
  interrupt: () => replay(fixture('interrupt')),
  resume: () => replay(fixture('tiny-resume')),
};

const CWD = 'C:\\work\\project';
const CONTROLS = { model: 'opencode/big-pickle' };

function deps(played: Replay) {
  return { start: played.start, run, candidates: () => [process.execPath] };
}

const played = new WeakMap<ProviderDriver, Replay>();

driverContract({
  name: 'opencode (recorded)',
  create: (context, scenario) => {
    const replayed = SCENARIOS[scenario]();
    const driver = new OpenCodeDriver(context, deps(replayed));
    played.set(driver, replayed);
    return driver;
  },
  processes: (driver) => {
    const replayed = played.get(driver);
    return replayed ? countProcesses(replayed) : { started: 0, running: 0 };
  },
  cwd: CWD,
  controls: CONTROLS,
  prompts: {
    tiny: 'Reply with the single word: ok',
    long: 'Write the numbers from 1 to 300, one per line, and nothing else.',
    resume: 'Which single word did you reply with before? Reply with that word only.',
  },
});

const cleanup: (() => void | Promise<void>)[] = [];
/** The interface language the driver reads, at the moment it reads it. */
let language: 'en' | 'es' = 'en';
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function setup(
  played: Replay,
  kept?: string,
  runner: CommandRunner = run,
  now?: () => number,
): OpenCodeDriver {
  const cacheDir = kept ?? mkdtempSync(join(tmpdir(), 'complot-opencode-test-'));
  const context: DriverContext = {
    cacheDir,
    executableOverride: null,
    get language() {
      return language;
    },
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  };
  const driver = new OpenCodeDriver(context, {
    ...deps(played),
    run: runner,
    ...(now === undefined ? {} : { now }),
  });
  cleanup.push(async () => {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
    for (const process of played.processes) expect(process.unexpected).toEqual([]);
  });
  return driver;
}

describe('opencode catalog', () => {
  it('reads models with their variants and cost, and agents with their rules', () => {
    const models = parseModels(MODELS);
    expect(models.map((model) => [model.id, model.name, model.variants, model.free])).toEqual([
      ['opencode/big-pickle', 'Big Pickle', [], true],
      [
        'opencode/deepseek-v4.1-flash-free',
        'DeepSeek V4.1 Flash Free',
        ['low', 'high', 'max'],
        true,
      ],
    ]);
    const agents = parseAgents(AGENTS);
    expect(agents.map((agent) => [agent.name, agent.kind])).toEqual([
      ['build', 'primary'],
      ['plan', 'primary'],
      ['title', 'primary'],
      ['general', 'subagent'],
    ]);
  });

  it('asks before edits, commands and outside work, but never widens a refusal', () => {
    const [build, plan] = parseAgents(AGENTS);
    expect(carefulRules(build ?? null)).toEqual({
      edit: 'ask',
      bash: 'ask',
      external_directory: 'ask',
    });
    expect(carefulRules(plan ?? null)).toEqual({ bash: 'ask', external_directory: 'ask' });
  });
});

describe('opencode instructions', () => {
  it('writes the text once, named by its content, and lists it in the inline configuration', () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-opencode-test-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const one = instructionsEnv(dir, 'Be brief.', undefined);
    const two = instructionsEnv(dir, 'Be brief.', undefined);
    expect(one).toEqual(two);
    const [file] = (JSON.parse(one.OPENCODE_CONFIG_CONTENT ?? '{}') as { instructions: string[] })
      .instructions;
    expect(file && readFileSync(file, 'utf8')).toBe('Be brief.');
    expect(instructionsEnv(dir, null, undefined)).toEqual({});
    expect(instructionsEnv(dir, '  ', undefined)).toEqual({});
  });

  it('keeps inline configuration the environment already had, and its own instruction files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-opencode-test-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const env = instructionsEnv(
      dir,
      'Be brief.',
      JSON.stringify({ theme: 'x', instructions: ['C:/rules/team.md'] }),
    );
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}');
    expect(config.theme).toBe('x');
    expect(config.instructions[0]).toBe('C:/rules/team.md');
    expect(config.instructions).toHaveLength(2);
  });

  it('is offered only from the version it was checked on', () => {
    expect(versionAtLeast('1.19.0', [1, 19, 0])).toBe(true);
    expect(versionAtLeast('1.20.3', [1, 19, 0])).toBe(true);
    expect(versionAtLeast('2.0.0', [1, 19, 0])).toBe(true);
    expect(versionAtLeast('1.18.9', [1, 19, 0])).toBe(false);
    expect(versionAtLeast('0.9.0', [1, 19, 0])).toBe(false);
    expect(versionAtLeast(null, [1, 19, 0])).toBe(false);
    expect(versionAtLeast('dev', [1, 19, 0])).toBe(false);
  });
});

describe('opencode driver, replayed', () => {
  it('probes the version and says what OpenCode cannot do here', async () => {
    const probe = await setup(SCENARIOS.tiny()).probe();
    expect(probe).toMatchObject({ state: 'ready', version: '1.19.0', account: null });
    expect(probe.capabilities).toEqual(
      expect.arrayContaining([
        'approvals',
        'interrupt',
        'resume',
        'fork',
        'images',
        'tools',
        'instructions',
      ]),
    );
    expect(probe.missing).toMatchObject({ limits: openCodeStrings.en.limits });
    expect(probe.missing).not.toHaveProperty('instructions');
  });

  it('starts every OpenCode with its own updater off', async () => {
    const commands: Parameters<CommandRunner>[0][] = [];
    const played = replay(fixture('approval'));
    const driver = setup(played, undefined, async (spec, timeoutMs) => {
      commands.push(spec);
      return run(spec, timeoutMs);
    });
    await driver.probe();
    const session = await driver.open(recorder(CWD, CONTROLS).options());
    cleanup.push(() => session.close());
    // The two lists, the probe's agent and the session's agent.
    const starts = [...commands, ...played.processes.map((process) => process.spec)];
    expect(starts.length).toBeGreaterThanOrEqual(4);
    for (const spec of starts) expect(spec.env.OPENCODE_DISABLE_AUTOUPDATE).toBe('true');
  });

  it('hands an agent its instructions as an instruction file of its configuration', async () => {
    const played = replay(fixture('approval'));
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(rec.options({ instructions: 'You are Research.' }));
    cleanup.push(() => session.close());
    const env = played.processes[1]?.spec.env ?? {};
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') as { instructions?: string[] };
    expect(config.instructions).toHaveLength(1);
    const [file] = config.instructions ?? [];
    expect(file && readFileSync(file, 'utf8')).toBe('You are Research.');
    // The careful rules still go with it.
    expect(env.OPENCODE_PERMISSION).toBeDefined();
  });

  it('passes nothing when there are no instructions', async () => {
    const played = replay(fixture('approval'));
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    expect(played.processes[1]?.spec.env.OPENCODE_CONFIG_CONTENT).toBeUndefined();
  });

  it('keeps the provider names a session showed for the next start', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'complot-opencode-test-'));
    const first = setup(replay(fixture('approval')), cacheDir);
    await first.probe();
    await first.controls(CONTROLS);
    const rec = recorder(CWD, CONTROLS);
    const session = await first.open(rec.options());
    await session.close();
    await first.dispose();
    expect(readFileSync(join(cacheDir, 'providers.json'), 'utf8')).toContain(
      '"opencode":"OpenCode"',
    );
    // What was saved is what the next start shows, before any session of its own.
    writeFileSync(join(cacheDir, 'providers.json'), JSON.stringify({ opencode: 'Saved name' }));
    const second = setup(SCENARIOS.tiny(), cacheDir);
    const model = (await second.controls(CONTROLS)).find((control) => control.id === 'model');
    expect(model?.options.map((option) => option.group)).toEqual(['Saved name', 'Saved name']);
  });

  it('offers models by provider, the chosen model variants, agents and permissions', async () => {
    const driver = setup(SCENARIOS.tiny());
    const controls = await driver.controls({ model: 'opencode/deepseek-v4.1-flash-free' });
    const model = controls.find((control) => control.id === 'model');
    expect(
      model?.options.map((option) => [option.id, option.label, option.group, option.hint]),
    ).toEqual([
      // OpenCode names its own provider "OpenCode" ("OpenCode/Big Pickle"), never "opencode".
      ['opencode/big-pickle', 'Big Pickle', 'OpenCode', 'Free'],
      ['opencode/deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash Free', 'OpenCode', null],
    ]);
    const variant = controls.find((control) => control.id === 'effort');
    expect(variant).toMatchObject({ label: 'Variant', value: 'default', defaultValue: 'default' });
    expect(variant?.options.map((option) => [option.id, option.label])).toEqual([
      ['low', 'Low'],
      ['high', 'High'],
      ['max', 'Max'],
      ['default', 'Default'],
    ]);
    const agent = controls.find((control) => control.id === 'agent');
    expect(agent?.options.map((option) => option.id)).toEqual(['build', 'plan']);
    const access = controls.find((control) => control.id === 'permissionMode');
    expect(access?.defaultValue).toBe('ask');
    expect(access?.options.map((option) => [option.id, option.risk])).toEqual([
      ['ask', 'none'],
      ['config', 'unrestricted'],
    ]);
    // A model without variants has no variant control.
    const plain = await driver.controls({ model: 'opencode/big-pickle' });
    expect(plain.some((control) => control.id === 'effort')).toBe(false);
  });

  it('starts the careful process and asks with OpenCode choices before a command', async () => {
    const played = replay(fixture('approval'));
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    const env = played.processes[1]?.spec.env ?? {};
    expect(JSON.parse(env.OPENCODE_PERMISSION ?? '{}')).toEqual({
      edit: 'ask',
      bash: 'ask',
      external_directory: 'ask',
    });
    await session.send({
      text: 'Use your bash tool to run exactly this command: echo hi > note.txt',
      attachments: [],
    });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    const [request] = rec.requests;
    expect(request?.choices).toEqual([
      { id: 'once', label: 'Allow once', role: 'allow' },
      { id: 'always', label: 'Always allow', role: 'allowAlways' },
      { id: 'reject', label: 'Reject', role: 'deny', dismisses: true },
    ]);
    const tools = rec.events.flatMap((event) => (event.type === 'tool' ? [event.tool] : []));
    expect(tools.at(-1)).toMatchObject({
      name: 'bash',
      category: 'command',
      status: 'done',
      detail: { command: 'echo hi > note.txt', exitCode: 0 },
    });
  });

  it('shows the diff of an edit it asks about, and keeps it once refused', async () => {
    const played = replay(fixture('edit-deny'));
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(
      rec.options({
        onRequest: async (request) => {
          rec.requests.push(request);
          return { choiceId: 'reject', text: null, picks: {} };
        },
      }),
    );
    cleanup.push(() => session.close());
    await session.send({
      text: 'Use your edit tool to replace the word hi with bye in note.txt.',
      attachments: [],
    });
    await rec.next('turnEnded');
    expect(rec.requests[0]?.detail).toMatchObject({ type: 'edit', added: 1, removed: 1 });
    // As a thread draws it: the title holds the detail's path, so the card says it once,
    // written from the thread's folder.
    const asked = rec.requests[0];
    const askedPath = asked?.detail?.type === 'edit' ? asked.detail.path : '';
    expect(askedPath).not.toBe('');
    expect(asked?.title).toContain(askedPath);
    expect(pathsFromFolder(asked?.title ?? '', CWD)).toBe('note.txt');
    const edit = rec.events
      .flatMap((event) => (event.type === 'tool' ? [event.tool] : []))
      .filter((tool) => tool.name === 'edit')
      .at(-1);
    expect(edit?.status).toBe('denied');
    expect(edit?.detail).toMatchObject({ type: 'edit', added: 1, removed: 1 });
    expect(edit?.detail?.type === 'edit' && edit.detail.patch).toContain('-hi\n+bye');
  });

  it('runs OpenCode settings untouched only when chosen (fixture only)', async () => {
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const session = await driver.open(
      recorder(CWD, { ...CONTROLS, permissionMode: 'config' }).options(),
    );
    cleanup.push(() => session.close());
    expect(played.processes[1]?.spec.env.OPENCODE_PERMISSION).toBeUndefined();
    // Back to asking needs a process with the rules.
    expect(await session.setControl('permissionMode', 'ask')).toBe('restartNeeded');
  });

  it('lets calls to the app’s own servers through by an allow rule, in every mode', async () => {
    const own = [
      { name: 'complot-memory', url: 'http://127.0.0.1:9/mcp/memory', headers: {}, own: true },
      { name: 'app-notes', url: 'https://notes.example/mcp', headers: {} },
    ];
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const session = await driver.open(recorder(CWD, CONTROLS).options({ toolServers: own }));
    cleanup.push(() => session.close());
    // OpenCode names an MCP tool `<server>_<tool>`; its rules take wildcards and
    // the last matching rule wins (checked with `opencode agent list`).
    expect(JSON.parse(played.processes[1]?.spec.env.OPENCODE_PERMISSION ?? '{}')).toEqual({
      edit: 'ask',
      bash: 'ask',
      external_directory: 'ask',
      'complot-memory_*': 'allow',
    });

    const asConfigured = SCENARIOS.tiny();
    const other = setup(asConfigured);
    await other.probe();
    const plain = await other.open(
      recorder(CWD, { ...CONTROLS, permissionMode: 'config' }).options({ toolServers: own }),
    );
    cleanup.push(() => plain.close());
    expect(JSON.parse(asConfigured.processes[1]?.spec.env.OPENCODE_PERMISSION ?? '{}')).toEqual({
      'complot-memory_*': 'allow',
    });
  });

  it('restarts to change to an agent whose rules differ', async () => {
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const session = await driver.open(recorder(CWD, CONTROLS).options());
    cleanup.push(() => session.close());
    expect(await session.setControl('agent', 'plan')).toBe('restartNeeded');
  });
});

it('names its controls in the interface language; the values keep the words of the tool', async () => {
  const driver = setup(SCENARIOS.tiny());
  const en = await driver.controls({ model: 'opencode/deepseek-v4.1-flash-free' });
  language = 'es';
  try {
    const shown = await driver.controls({ model: 'opencode/deepseek-v4.1-flash-free' });
    const labels = shown.map((control) => control.label);
    expect(labels).toEqual(['Modelo', 'Variante', 'Agente', 'Permisos']);
    // Its permissions are the app's words over the tool's settings: they follow the language too.
    const tools = (controls: typeof en) =>
      controls
        .filter((control) => control.id !== 'permissionMode')
        .map((control) => control.options.map((option) => option.label));
    expect(tools(shown)).toEqual(tools(en));
  } finally {
    language = 'en';
  }
});

/**
 * OpenCode 1.19.6 with its free allowance spent (`refused.jsonl`, recorded with the
 * harness and `--print-logs`): the gateway refuses the request, the tool writes the
 * refusal to its error stream as one log line, and never answers the prompt until it
 * is cancelled. `acp-help.txt` is that version's `opencode acp --help`.
 * `recovers.hand-written.jsonl` is that start, then a hand-written tail (each line
 * marked `handWritten`): a stream error, then the answer within the grace.
 */
describe('opencode, when its gateway refuses', () => {
  const HELP = readFileSync(here('acp-help.txt'), 'utf8');
  /** OpenCode's list commands, and this help on the error stream, where it writes it. */
  const helped =
    (help: string): CommandRunner =>
    async (spec, timeoutMs) =>
      spec.args[0] === 'acp' && spec.args.includes('--help')
        ? { code: 0, stdout: '', stderr: help, timedOut: false }
        : run(spec, timeoutMs);
  const withHelp = helped(HELP);
  // The test switch scales the grace with the quiet line: 1.8 s gives a grace of 0.4 s.
  const GRACE_MS = 400;
  const shortGrace = () => {
    vi.stubEnv('COMPLOT_TEST_SILENCE_MS', '1800,4000');
    cleanup.push(() => {
      vi.unstubAllEnvs();
    });
  };
  /** Just before the recorded turns: their log lines are stamped after it. */
  const recordedBefore = () => Date.parse('2026-12-14T20:02:50.000Z');
  const FREE = { model: 'opencode/deepseek-v4.1-flash-free' };

  it('ends the turn after the grace as failed, with the reason in its own words, and the next turn starts clean', async () => {
    shortGrace();
    const played = replay(fixture('refused'));
    const driver = setup(played, undefined, withHelp, recordedBefore);
    await driver.probe();
    const rec = recorder(CWD, FREE);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    // The session reads OpenCode's error lines only: its help lists both switches.
    expect(played.processes[1]?.spec.args).toEqual(['acp', '--print-logs', '--log-level', 'ERROR']);

    const sent = Date.now();
    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    // The refusal's line arrives at once; the turn waits out the grace for a sign of life.
    await new Promise((resolve) => setTimeout(resolve, GRACE_MS / 2));
    expect(rec.events.some((event) => event.type === 'turnEnded')).toBe(false);
    const first = await rec.next('turnEnded');
    expect(Date.now() - sent).toBeGreaterThanOrEqual(GRACE_MS - 20);
    expect(first).toMatchObject({ status: 'failed', error: 'Free usage limit reached.' });
    const notices = rec.events.filter((event) => event.type === 'notice');
    expect(notices).toEqual([
      {
        type: 'notice',
        level: 'error',
        code: 'limitReached',
        text: 'Free usage limit reached.',
        resetsAt: null,
      },
    ]);
    // The tool still held the prompt: it was cancelled, so the next one is heard.
    const written = played.processes[1]?.written ?? [];
    expect(written.filter((message) => message.method === 'session/cancel')).toHaveLength(1);

    const from = rec.events.length;
    await session.send({ text: 'Reply with the single word: yes', attachments: [] });
    const second = await rec.next('turnEnded', from);
    expect(second).toMatchObject({ status: 'failed', error: 'Free usage limit reached.' });
    // Never the gateway's offer or its link, anywhere.
    const said = JSON.stringify(rec.events);
    expect(said).not.toMatch(/subscribe|https?:|AI_APICallError/);
    expect(played.processes[1]?.unexpected).toEqual([]);
  });

  it('goes on when the tool answers within the grace after a stream error (hand-written tail)', async () => {
    shortGrace();
    const played = replay(fixture('recovers.hand-written'));
    const driver = setup(played, undefined, withHelp, recordedBefore);
    await driver.probe();
    const rec = recorder(CWD, FREE);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    expect(await rec.next('turnEnded')).toMatchObject({ status: 'completed', error: null });
    expect(rec.events).toContainEqual(expect.objectContaining({ type: 'textDone', text: 'ok' }));
    // A brief limit the tool got past is not the person's limit, and nothing was cancelled.
    expect(rec.events.some((event) => event.type === 'notice')).toBe(false);
    const written = played.processes[1]?.written ?? [];
    expect(written.some((message) => message.method === 'session/cancel')).toBe(false);
    expect(played.processes[1]?.unexpected).toEqual([]);
  });

  it('starts with only the switches the help lists', async () => {
    const without = HELP.split('\n')
      .filter((line) => !line.includes('--log-level'))
      .join('\n');
    const played = replay(fixture('refused'));
    const driver = setup(played, undefined, helped(without), recordedBefore);
    await driver.probe();
    const session = await driver.open(recorder(CWD, FREE).options());
    cleanup.push(() => session.close());
    expect(played.processes[1]?.spec.args).toEqual(['acp', '--print-logs']);
  });

  it('starts without the log switch where the help does not list it', async () => {
    const played = replay(fixture('tiny-resume'), { only: [1, 2] });
    const driver = setup(played);
    await driver.probe();
    const session = await driver.open(recorder(CWD, CONTROLS).options());
    cleanup.push(() => session.close());
    expect(played.processes[1]?.spec.args).toEqual(['acp']);
  });

  const lines = fixture('refused').flatMap((entry) => (entry.dir === 'err' ? [entry.line] : []));
  const [refused, titled] = lines;
  const SESSION = 'ses_d89d958d2ffe3lIEyiohv79i9L';

  it('reads the reason from the refusal’s log line, never the offer or its link', () => {
    expect(lines).toHaveLength(3);
    expect(streamRefusal(refused ?? '', SESSION, recordedBefore())).toEqual({
      reason: 'Free usage limit reached.',
      limit: true,
    });
    // Its own naming of the conversation failing is not the turn.
    expect(streamRefusal(titled ?? '', SESSION, recordedBefore())).toBeNull();
    // Another session's line, a line from before the turn, and no turn at all.
    expect(streamRefusal(refused ?? '', 'ses_other', recordedBefore())).toBeNull();
    expect(streamRefusal(refused ?? '', SESSION, Date.parse('2026-12-14T21:00:00Z'))).toBeNull();
    expect(streamRefusal(refused ?? '', SESSION, null)).toBeNull();
    // A line cut at the stream's bound still has its reason.
    expect(streamRefusal((refused ?? '').slice(0, 420), SESSION, recordedBefore())?.reason).toBe(
      'Free usage limit reached.',
    );
  });

  it('keeps the first sentence of any reason, and calls only a usage limit a limit', () => {
    expect(
      reasonSentence(
        'AI_RetryError: Failed after 3 attempts. Last error: Rate limit exceeded. Retry later',
      ),
    ).toBe('Rate limit exceeded.');
    expect(
      reasonSentence('AI_APICallError: Model gpt-5.1 is not available (https://x.test/a)'),
    ).toBe('Model gpt-5.1 is not available');
    expect(isUsageLimit('Free usage limit reached.')).toBe(true);
    expect(isUsageLimit('Rate limit exceeded.')).toBe(true);
    expect(isUsageLimit('Model gpt-5.1 is not available')).toBe(false);
    expect(
      streamRefusal(
        'timestamp=2026-12-14T20:03:00.484Z level=ERROR message="stream error" session.id=s small=false error.error="AI_APICallError: Invalid API key."',
        's',
        recordedBefore(),
      ),
    ).toEqual({ reason: 'Invalid API key.', limit: false });
  });

  it('says only an error line of its log when it stops, in the error’s own sentence', () => {
    expect(describeLogLine(refused ?? '')).toBe('Free usage limit reached.');
    expect(
      describeLogLine('timestamp=x level=INFO run=1 message="all LSPs are disabled"'),
    ).toBeNull();
    expect(describeLogLine('Segmentation fault')).toBe('Segmentation fault');
  });
});
