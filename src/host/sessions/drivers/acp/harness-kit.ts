/**
 * The shared body of each driver's standalone harness: drives an installed
 * tool through its driver, without the engine, and prints every `DriverEvent`
 * as one JSON line. A real turn spends the person's plan: keep prompts to one
 * line.
 *
 *   probe
 *   controls [--model m] [--effort e]
 *   turn --cwd <dir> --prompt "Reply with: ok" [--model m] [--effort e] [--mode m] [--agent a]
 *        [--answer <role or choice id>,…] [--interrupt-on-text] [--interrupt-after <ms>]
 *        [--next <prompt>] [--again <prompt>] [--resume <id>] [--fork] [--image <path>]
 *        [--selections <file.json>]   (noted lines: a JSON array of `selection` attachments)
 *        [--instructions <text>] [--record <file.jsonl>] [--tool-arg <arg>]…
 *   session --cwd <dir> [--hold <ms>] [--resume <id> [--fork]]   (no prompt: opens, holds, closes)
 *   limits [--record <file.jsonl>]   (plan usage, through the tool's own way; never a turn)
 *
 * `--next` closes the session after the first turn and resumes it in a new
 * process for a second one; `--again` sends a second prompt on the same
 * process. `--tool-arg` adds one argument to every process started (a logging
 * switch the installed version lists in its help, say). `--record` writes the
 * wire, sanitized, for replay tests, and the tool's error stream as `err`
 * lines. Every process started is listed on stderr with its PID, and each
 * line the tool writes to its error stream is shown there, cleaned.
 */

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Attachment, PersonRequest, RequestAnswer } from '../../../../shared/sessions.ts';
import type { DriverContext, DriverEvent, ProviderDriver, SessionOptions } from '../../driver.ts';
import { type ProcessStarter, startProcess } from './process.ts';
import { maskSecrets, replacePaths, type SanitizeRules, sanitizeMessage } from './sanitize.ts';

export interface HarnessTarget {
  readonly name: string;
  /** Builds the driver with this starter (it records and lists processes). */
  create(context: DriverContext, start: ProcessStarter): ProviderDriver;
  /** What to drop or mask from this tool's wire before it is kept as a fixture. */
  readonly rules: (paths: SanitizeRules['paths']) => SanitizeRules;
  /** Wire lines are JSON-RPC (`rpc`) or one event per line (`events`). */
  readonly wire: 'rpc' | 'events';
}

export async function runHarness(target: HarnessTarget, argv: readonly string[]): Promise<void> {
  const command = argv[0] ?? 'probe';
  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      cwd: { type: 'string' },
      prompt: { type: 'string' },
      next: { type: 'string' },
      again: { type: 'string' },
      'tool-arg': { type: 'string', multiple: true, default: [] },
      model: { type: 'string' },
      effort: { type: 'string' },
      mode: { type: 'string' },
      agent: { type: 'string' },
      answer: { type: 'string', default: '' },
      'interrupt-on-text': { type: 'boolean', default: false },
      'interrupt-after': { type: 'string' },
      resume: { type: 'string' },
      fork: { type: 'boolean', default: false },
      image: { type: 'string' },
      selections: { type: 'string' },
      instructions: { type: 'string' },
      record: { type: 'string' },
      hold: { type: 'string', default: '0' },
      language: { type: 'string', default: 'en' },
    },
  });

  const started = Date.now();
  const print = (value: object) =>
    process.stdout.write(`${maskSecrets(JSON.stringify({ t: Date.now() - started, ...value }))}\n`);
  const log = (level: string) => (message: string, fields?: Record<string, unknown>) =>
    process.stderr.write(
      `${maskSecrets(`[${level}] ${message} ${fields ? JSON.stringify(fields) : ''}`)}\n`,
    );

  const cwd = resolve(values.cwd ?? process.cwd());
  const record = values.record ? resolve(values.record) : null;
  if (record) {
    mkdirSync(dirname(record), { recursive: true });
    writeFileSync(record, '');
  }
  const rules = target.rules({
    replace: [
      [cwd, 'C:\\work\\project'],
      [homedir(), 'C:\\Users\\person'],
      [tmpdir(), 'C:\\Temp'],
    ],
    // Whole words only: an account named like a common word must not rewrite tool vocabulary.
    words: [
      [hostname(), 'machine'],
      [basename(homedir()), 'person'],
    ],
  });

  let conn = 0;
  const pids: number[] = [];
  const extraArgs = values['tool-arg'];
  const start: ProcessStarter = (given) => {
    const id = ++conn;
    const spec = { ...given, args: [...given.args, ...extraArgs] };
    const child = startProcess(spec, {
      log: { warn: log('warn') },
      onStderr: (line) => {
        process.stderr.write(`[stderr conn ${id}] ${line}\n`);
        if (!record) return;
        const kept = maskSecrets(replacePaths(line, rules.paths));
        appendFileSync(record, `${JSON.stringify({ conn: id, dir: 'err', line: kept })}\n`);
      },
      onWire: (direction, line) => {
        if (!record) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        const msg = sanitizeMessage(parsed, rules);
        if (msg) appendFileSync(record, `${JSON.stringify({ conn: id, dir: direction, msg })}\n`);
      },
    });
    if (child.pid !== null) pids.push(child.pid);
    process.stderr.write(`[process] conn ${id} pid ${child.pid} args ${spec.args.join(' ')}\n`);
    return child;
  };

  const cacheDir = join(tmpdir(), `complot-${target.name}-harness`);
  mkdirSync(cacheDir, { recursive: true });
  const context: DriverContext = {
    cacheDir,
    executableOverride: process.env.COMPLOT_HARNESS_EXECUTABLE ?? null,
    language: values.language === 'es' ? 'es' : 'en',
    log: { debug: () => undefined, info: log('info'), warn: log('warn'), error: log('error') },
  };
  const driver = target.create(context, start);

  const controls: Record<string, string> = {};
  if (values.model) controls.model = values.model;
  if (values.effort) controls.effort = values.effort;
  if (values.mode) controls.permissionMode = values.mode;
  if (values.agent) controls.agent = values.agent;

  const answers = values.answer.split(',').filter(Boolean);
  const onRequest = async (request: PersonRequest, signal: AbortSignal): Promise<RequestAnswer> => {
    print({ request });
    const wanted = answers.shift() ?? 'deny';
    const choice =
      request.choices.find((entry) => entry.id === wanted) ??
      request.choices.find((entry) => entry.role === wanted) ??
      null;
    await new Promise((done) => setTimeout(done, 300));
    if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    print({ answered: choice?.id ?? null });
    return { choiceId: choice?.id ?? null, text: null, picks: {} };
  };

  const attachments: Attachment[] = values.image
    ? [{ kind: 'image', path: resolve(values.image), name: basename(values.image) }]
    : [];
  // Noted lines, as the app sends them: a JSON array of `selection` attachments.
  if (values.selections) {
    attachments.push(
      ...(JSON.parse(readFileSync(resolve(values.selections), 'utf8')) as Attachment[]),
    );
  }

  try {
    if (command === 'probe') {
      print({ probe: await driver.probe() });
    } else if (command === 'limits') {
      print({ limits: (await driver.limits?.()) ?? null });
    } else if (command === 'controls') {
      await driver.probe();
      print({ controls: await driver.controls(controls) });
    } else if (command === 'session') {
      await driver.probe();
      const session = await driver.open(options(values.resume ?? null, values.fork));
      await new Promise((done) => setTimeout(done, Number(values.hold)));
      await session.close();
    } else if (command === 'turn') {
      await driver.probe();
      const first = await runTurn(
        values.prompt ?? 'Reply with the single word: ok',
        values.resume ?? null,
        values.fork,
      );
      if (values.next && first) {
        await runTurn(values.next, first, false);
      }
    } else {
      process.stderr.write(`Unknown command ${command}\n`);
      process.exitCode = 2;
    }
  } catch (error) {
    print({ error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  } finally {
    await driver.dispose();
    process.stderr.write(`[process] started ${pids.join(', ') || 'none'}\n`);
  }

  function options(
    resume: string | null,
    fork: boolean,
    onEvent?: (event: DriverEvent) => void,
  ): SessionOptions {
    return {
      cwd,
      env: {},
      controls,
      resume,
      fork,
      instructions: values.instructions ?? null,
      toolServers: [],
      additionalDirectories: [],
      onEvent: (event) => {
        print({ event });
        onEvent?.(event);
      },
      onRequest,
    };
  }

  async function runTurn(
    prompt: string,
    resume: string | null,
    fork: boolean,
  ): Promise<string | null> {
    let id: string | null = null;
    let ended: () => void = () => undefined;
    let interrupted = false;
    let session: Awaited<ReturnType<ProviderDriver['open']>> | null = null;
    const interrupt = () => {
      if (interrupted || !session) return;
      interrupted = true;
      print({ action: 'interrupt' });
      void session.interrupt();
    };
    session = await driver.open(
      options(resume, fork, (event) => {
        if (event.type === 'session') id = event.providerSessionId;
        if (event.type === 'turnEnded' || event.type === 'closed') ended();
        if (event.type === 'text' && values['interrupt-on-text']) interrupt();
      }),
    );
    // `--again` sends a second prompt on the same process once the first turn ended.
    for (const text of values.again ? [prompt, values.again] : [prompt]) {
      const done = new Promise<void>((resolve) => {
        ended = resolve;
      });
      interrupted = false;
      if (text !== prompt) print({ action: 'again' });
      await session.send({ text, attachments });
      const timer = values['interrupt-after']
        ? setTimeout(interrupt, Number(values['interrupt-after']))
        : null;
      const guard = setTimeout(() => ended(), 180_000);
      await done;
      clearTimeout(guard);
      if (timer !== null) clearTimeout(timer);
    }
    await session.close();
    return id;
  }
}
