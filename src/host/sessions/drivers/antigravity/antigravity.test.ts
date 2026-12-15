/**
 * The Antigravity driver against recorded conversations with the installed
 * `agy` (1.4.4, gemini-4-neon-low, sanitized). Its help and model list come
 * from `help.txt` and `models.txt` (`agy --help`, and a part of `agy models`).
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DriverContext, ProviderDriver } from '../../driver.ts';
import type { CommandRunner, ProcessStarter } from '../acp/process.ts';
import {
  countProcesses,
  loadRecording,
  type Matcher,
  type Recorded,
  type Replay,
  replay,
} from '../acp/replay.ts';
import { driverContract, recorder } from '../contract.test-suite.ts';
import { families, parseHelp, parseModels } from './catalog.ts';
import { AgyDriver } from './index.ts';
import { freshLines } from './session.ts';
import { agyStrings } from './strings.ts';

const here = (name: string) => join(import.meta.dirname, 'fixtures', name);
const fixture = (name: string) => loadRecording(here(`${name}.jsonl`));
const HELP = readFileSync(here('help.txt'), 'utf8');
const MODELS = readFileSync(here('models.txt'), 'utf8');

/** Lines are matched by their event; there are no request ids to map. */
const byEvent: Matcher = (recorded, written) => recorded.event === written.event;
const play = (recording: readonly Recorded[], only?: number[]) =>
  replay(recording, { match: byEvent, ids: false, ...(only ? { only } : {}) });

/** Antigravity's short commands, as recorded; nothing is started. */
const run: CommandRunner = async (spec) => ({
  code: 0,
  stdout:
    spec.args[0] === '--version'
      ? '1.4.4\n'
      : spec.args[0] === '--help'
        ? HELP
        : spec.args[0] === 'models'
          ? MODELS
          : '',
  stderr: '',
  timedOut: false,
});

const SCENARIOS = {
  tiny: () => play(fixture('tiny-resume'), [1]),
  interrupt: () => play(fixture('interrupt-send'), [1]),
  resume: () => play(fixture('tiny-resume')),
};

const CWD = 'C:\\work\\project';
const CONTROLS = { model: 'gemini-4-neon-low' };

function deps(start: ProcessStarter, runner: CommandRunner = run) {
  return { start, run: runner, candidates: () => [process.execPath], initTimeoutMs: 5_000 };
}

const played = new WeakMap<ProviderDriver, Replay>();

driverContract({
  name: 'antigravity (recorded)',
  create: (context, scenario) => {
    const replayed = SCENARIOS[scenario]();
    const driver = new AgyDriver(context, deps(replayed.start));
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
  start: ProcessStarter = played.start,
  runner: CommandRunner = run,
): AgyDriver {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-antigravity-test-'));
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
  const driver = new AgyDriver(context, deps(start, runner));
  cleanup.push(async () => {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
    for (const process of played.processes) expect(process.unexpected).toEqual([]);
  });
  return driver;
}

const words = agyStrings.en;

describe('antigravity catalog', () => {
  it('reads flags from the help and models with their efforts', () => {
    const help = parseHelp(HELP, '1.4.4');
    expect(help).toMatchObject({
      modes: ['accept-edits', 'auto', 'plan'],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      streamJson: true,
      conversation: true,
      addDir: true,
      skipPermissions: 'Auto-approve all tool permission requests without prompting',
    });
    const models = parseModels(MODELS);
    expect(models).toHaveLength(7);
    expect(models[3]).toEqual({
      id: 'gemini-4-neon-low',
      label: 'Gemini 4 Neon (Low)',
      family: 'gemini-4-neon',
      familyLabel: 'Gemini 4 Neon',
      effort: 'low',
      effortLabel: 'Low',
    });
    const [neon, sonnet] = families(models, help.efforts);
    expect(neon?.efforts.map((entry) => [entry.id, entry.label, entry.model])).toEqual([
      ['low', 'Low', 'gemini-4-neon-low'],
      ['medium', 'Medium', 'gemini-4-neon-medium'],
      ['high', 'High', 'gemini-4-neon-high'],
      ['xhigh', 'XHigh', 'gemini-4-neon-xhigh'],
    ]);
    expect(neon?.firstEffort).toBe('high');
    expect(sonnet).toMatchObject({ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' });
  });

  it('offers Max exactly where Antigravity lists it for a model', () => {
    // agy 1.4.4 takes `--effort max`, but `agy models` on this machine lists no
    // model with a Max effort (Gemini 4 Neon and Hydrogen stop at XHigh; Carbon,
    // Opus and Sonnet at High): an effort a model does not list is refused, so
    // none is offered. A model that lists it gets it, in Antigravity's words.
    const help = parseHelp(HELP, '1.4.4');
    expect(help.efforts).toContain('max');
    const listed = families(parseModels(MODELS), help.efforts);
    for (const family of listed) {
      expect(family.efforts.map((entry) => entry.id)).not.toContain('max');
    }
    const withMax = families(
      parseModels(`${MODELS}\ngemini-4-neon-max\tGemini 4 Neon (Max)\n`),
      help.efforts,
    );
    expect(withMax[0]?.efforts.map((entry) => [entry.id, entry.label, entry.model]).at(-1)).toEqual(
      ['max', 'Max', 'gemini-4-neon-max'],
    );
  });

  it('finds what a rolling stderr tail added', () => {
    expect(freshLines([], ['a'])).toEqual(['a']);
    expect(freshLines(['a', 'b'], ['a', 'b', 'c'])).toEqual(['c']);
    expect(freshLines(['a', 'b', 'c'], ['b', 'c', 'd'])).toEqual(['d']);
    expect(freshLines(['a'], ['a'])).toEqual([]);
  });
});

describe('antigravity driver, replayed', () => {
  it('probes the version and says what Antigravity cannot do when the app drives it', async () => {
    const probe = await setup(SCENARIOS.tiny()).probe();
    expect(probe).toMatchObject({ state: 'ready', version: '1.4.4', account: null });
    expect(probe.capabilities).toEqual(['interrupt', 'resume']);
    expect(probe.missing).toMatchObject({ approvals: words.approvals, images: words.images });
  });

  it('asks the tool who is signed in where its help lists login (1.5.30)', async () => {
    // `agy --help` on 1.5.30 lists the `login` subcommand; `agy login --status` exits 0 with
    // "Signed in as <address> (Google OAuth)." when signed in and 1 when not.
    const withLogin = (status: { code: number; stdout: string }): CommandRunner => {
      const calls: string[] = [];
      const runner: CommandRunner = async (spec, timeoutMs) => {
        calls.push(spec.args.join(' '));
        if (spec.args[0] === '--help') {
          return {
            code: 0,
            stdout: `${HELP}\n  login           Sign in to your account\n`,
            stderr: '',
            timedOut: false,
          };
        }
        if (spec.args[0] === 'login') return { ...status, stderr: '', timedOut: false };
        return run(spec, timeoutMs);
      };
      return runner;
    };
    const signedIn = await setup(
      SCENARIOS.tiny(),
      undefined,
      withLogin({ code: 0, stdout: 'Signed in as ana.lopez@example.com (Google OAuth).\n' }),
    ).probe();
    expect(signedIn).toMatchObject({
      state: 'ready',
      account: { label: 'ana.lopez@example.com', plan: null },
    });
    const signedOut = await setup(
      SCENARIOS.tiny(),
      undefined,
      withLogin({ code: 1, stdout: 'Not signed in.\n' }),
    ).probe();
    expect(signedOut).toMatchObject({ state: 'signedOut', reason: words.signedOut });
    // Any other ending says nothing about who is in: the tool stays ready.
    const unclear = await setup(
      SCENARIOS.tiny(),
      undefined,
      withLogin({ code: 2, stdout: '' }),
    ).probe();
    expect(unclear).toMatchObject({ state: 'ready', account: null });
  });

  it('offers models with the efforts each lists, and modes in its own names', async () => {
    const driver = setup(SCENARIOS.tiny());
    const controls = await driver.controls(CONTROLS);
    const model = controls.find((control) => control.id === 'model');
    expect(model?.options.map((option) => [option.id, option.label])).toEqual([
      ['gemini-4-neon', 'Gemini 4 Neon'],
      ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
    ]);
    expect(model?.value).toBe('gemini-4-neon');
    const effort = controls.find((control) => control.id === 'effort');
    expect(effort).toMatchObject({ label: 'Effort', value: 'low', defaultValue: 'high' });
    const mode = controls.find((control) => control.id === 'permissionMode');
    expect(mode).toMatchObject({
      label: 'Mode',
      value: 'request-review',
      defaultValue: 'request-review',
    });
    expect(mode?.options.map((option) => [option.id, option.risk])).toEqual([
      ['request-review', 'none'],
      ['accept-edits', 'elevated'],
      ['auto', 'elevated'],
      ['plan', 'none'],
      ['dangerously-skip-permissions', 'unrestricted'],
    ]);
    const sonnet = await driver.controls({ model: 'claude-sonnet-5-5' });
    expect(
      sonnet.find((control) => control.id === 'effort')?.options.map((option) => option.label),
    ).toEqual(['Low', 'Medium', 'High']);
  });

  it('starts the careful mode with the exact model id and the updater off', async () => {
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const session = await driver.open(recorder(CWD, CONTROLS).options());
    cleanup.push(() => session.close());
    const spec = played.processes[0]?.spec;
    expect(spec?.args).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--model',
      'gemini-4-neon-low',
      '-p=',
    ]);
    expect(spec?.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true');
  });

  it('starts every Antigravity with its own updater off', async () => {
    const commands: Parameters<CommandRunner>[0][] = [];
    const played = SCENARIOS.tiny();
    const driver = setup(played, played.start, async (spec, timeoutMs) => {
      commands.push(spec);
      return run(spec, timeoutMs);
    });
    await driver.probe();
    const session = await driver.open(recorder(CWD, CONTROLS).options());
    cleanup.push(() => session.close());
    // Its version, its help and its models, then the session itself.
    const starts = [...commands, ...played.processes.map((process) => process.spec)];
    expect(starts.length).toBeGreaterThanOrEqual(3);
    for (const spec of starts) expect(spec.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true');
  });

  it('shows a refused command as refused, with a notice', async () => {
    const played = play(fixture('refused'));
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    await session.send({
      text: 'Use your read_file tool to read note.txt, then use your run_command tool to run exactly this command: echo hi > out.txt',
      attachments: [],
    });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    const last = new Map<string, unknown>();
    for (const event of rec.events) if (event.type === 'tool') last.set(event.id, event.tool);
    expect([...last.values()]).toMatchObject([
      { name: 'read_file', category: 'read', status: 'done', detail: { type: 'read' } },
      {
        name: 'run_command',
        category: 'command',
        status: 'denied',
        deniedBy: 'tool',
        title: 'echo hi > out.txt',
        detail: { type: 'command', command: 'echo hi > out.txt' },
      },
    ]);
    const notice = rec.events.find((event) => event.type === 'notice');
    expect(notice).toMatchObject({ code: 'refused', text: words.refused('RunCommand') });
  });

  it('interrupts by stopping the process, then resumes the conversation on the next message', async () => {
    const played = play(fixture('interrupt-send'));
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    const id = (await rec.next('session')).providerSessionId;
    await session.send({
      text: 'Write the numbers from 1 to 300, one per line, and nothing else.',
      attachments: [],
    });
    await rec.next('text');
    await session.interrupt();
    expect((await rec.next('turnEnded')).status).toBe('interrupted');
    expect(played.processes[0]?.ending).toBe('killed');
    const from = rec.events.length;
    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    const ended = await rec.next('turnEnded', from);
    expect(ended.status).toBe('completed');
    expect(played.processes[1]?.spec.args).toEqual(
      expect.arrayContaining(['--conversation', id, '--model', 'gemini-4-neon-low']),
    );
    expect((await rec.next('textDone', from)).text.trim()).toBe('ok');
    expect(rec.events.some((event) => event.type === 'closed')).toBe(false);
  });

  it('applies a mode from the next message, in a process that resumes (fixture only)', async () => {
    const played = SCENARIOS.resume();
    const driver = setup(played);
    await driver.probe();
    const rec = recorder(CWD, CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    const id = (await rec.next('session')).providerSessionId;
    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    await rec.next('turnEnded');
    await expect(session.setControl('permissionMode', 'nope')).rejects.toThrow();
    await expect(session.setControl('effort', 'max')).rejects.toThrow();
    expect(await session.setControl('permissionMode', 'dangerously-skip-permissions')).toBe(
      'nextTurn',
    );
    const from = rec.events.length;
    await session.send({
      text: 'Which single word did you reply with before? Reply with that word only.',
      attachments: [],
    });
    await rec.next('turnEnded', from);
    expect(played.processes[0]?.ending).toBe('ended');
    expect(played.processes[1]?.spec.args).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--model',
      'gemini-4-neon-low',
      '--dangerously-skip-permissions',
      '--conversation',
      id,
      '-p=',
    ]);
  });

  it('passes a mode refused for the account on in its words, and falls back', async () => {
    // Antigravity's own warning, as it printed it for `--mode auto` on this machine.
    const warning =
      'warning: --mode auto is not available for this account; continuing in the default mode.';
    const played = SCENARIOS.tiny();
    const start: ProcessStarter = (spec) => ({ ...played.start(spec), stderrTail: () => warning });
    const driver = setup(played, start);
    await driver.probe();
    const rec = recorder(CWD, { ...CONTROLS, permissionMode: 'auto' });
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    expect(played.processes[0]?.spec.args).toEqual(expect.arrayContaining(['--mode', 'auto']));
    expect(rec.events).toEqual(
      expect.arrayContaining([
        { type: 'notice', level: 'warn', code: 'warning', text: warning, resetsAt: null },
        { type: 'control', id: 'permissionMode', value: 'request-review' },
      ]),
    );
    const mode = (await driver.controls({})).find((control) => control.id === 'permissionMode');
    expect(mode?.options.find((option) => option.id === 'auto')?.unavailable).toBe(warning);
  });

  it('fails to open with Antigravity words when it refuses its flags', async () => {
    const error =
      'invalid model selection (--model "nonexistent-model-x" --effort ""): model nonexistent-model-x is not recognized as a known model or custom model in settings';
    const recording: Recorded[] = [
      {
        conn: 1,
        dir: 'in',
        msg: {
          event: 'result',
          result: { conversation_id: '', status: 'ERROR', response: '', error },
        },
      },
    ];
    const played = replay(recording, { match: byEvent, ids: false, afterLast: 'exit' });
    const driver = setup(played);
    await driver.probe();
    await expect(driver.open(recorder(CWD, CONTROLS).options())).rejects.toThrow(error);
  });
});

it('names its controls in the interface language; the values keep the words of the tool', async () => {
  const driver = setup(SCENARIOS.tiny());
  const en = await driver.controls(CONTROLS);
  language = 'es';
  try {
    const shown = await driver.controls(CONTROLS);
    const labels = shown.map((control) => control.label);
    expect(labels).toEqual(['Modelo', 'Esfuerzo', 'Modo']);
    expect(shown.map((control) => control.options.map((option) => option.label))).toEqual(
      en.map((control) => control.options.map((option) => option.label)),
    );
  } finally {
    language = 'en';
  }
});

it('says why its check failed in the interface language', async () => {
  const failing: CommandRunner = async (spec) => ({
    code: spec.args[0] === '--help' ? 2 : 0,
    stdout: spec.args[0] === '--version' ? '1.4.4\n' : '',
    stderr: '',
    timedOut: false,
  });
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-antigravity-test-'));
  language = 'es';
  try {
    const driver = new AgyDriver(
      {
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
      },
      { ...deps(SCENARIOS.tiny().start), run: failing },
    );
    const status = await driver.probe();
    expect(status.state).toBe('error');
    expect(status.reason).toBe('Antigravity no respondió: código de salida 2');
    await driver.dispose();
  } finally {
    language = 'en';
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
