/**
 * The OpenCode driver against recorded conversations with the installed tool
 * (OpenCode 1.19.0, opencode/big-pickle, sanitized). Its model and agent
 * lists come from `models.txt` (trimmed `opencode models --verbose` output)
 * and `agents.txt` (a small `opencode agent list` in the same format).
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DriverContext, ProviderDriver } from '../../driver.ts';
import type { CommandRunner } from '../acp/process.ts';
import { countProcesses, loadRecording, type Replay, replay } from '../acp/replay.ts';
import { driverContract, recorder } from '../contract.test-suite.ts';
import { carefulRules, parseAgents, parseModels } from './catalog.ts';
import { OpenCodeDriver } from './index.ts';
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
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function setup(played: Replay): OpenCodeDriver {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-opencode-test-'));
  const context: DriverContext = {
    cacheDir,
    executableOverride: null,
    language: 'en',
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  };
  const driver = new OpenCodeDriver(context, deps(played));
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

describe('opencode driver, replayed', () => {
  it('probes the version and says what OpenCode cannot do here', async () => {
    const probe = await setup(SCENARIOS.tiny()).probe();
    expect(probe).toMatchObject({ state: 'ready', version: '1.19.0', account: null });
    expect(probe.capabilities).toEqual(
      expect.arrayContaining(['approvals', 'interrupt', 'resume', 'fork', 'images', 'tools']),
    );
    expect(probe.missing).toMatchObject({
      limits: openCodeStrings.en.limits,
      instructions: openCodeStrings.en.instructions,
    });
  });

  it('offers models by provider, the chosen model variants, agents and permissions', async () => {
    const driver = setup(SCENARIOS.tiny());
    const controls = await driver.controls({ model: 'opencode/deepseek-v4.1-flash-free' });
    const model = controls.find((control) => control.id === 'model');
    expect(
      model?.options.map((option) => [option.id, option.label, option.group, option.hint]),
    ).toEqual([
      ['opencode/big-pickle', 'Big Pickle', 'opencode', 'Free'],
      ['opencode/deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash Free', 'opencode', null],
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
