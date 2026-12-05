/**
 * A standalone harness for the Codex driver: drives the installed tool
 * without the engine and prints every `DriverEvent` as one JSON line.
 *
 *   node src/host/sessions/drivers/codex/harness.ts probe
 *   node src/host/sessions/drivers/codex/harness.ts controls [--model m]
 *   node src/host/sessions/drivers/codex/harness.ts limits
 *   node src/host/sessions/drivers/codex/harness.ts turn --cwd <dir> --prompt "Reply with: ok"
 *        [--model m] [--effort e] [--approval untrusted|on-request|never]
 *        [--sandbox read-only|workspace-write|danger-full-access]
 *        [--answer accept,decline] [--interrupt-after <ms>] [--steer <text> --steer-after <ms>]
 *        [--next <prompt>] [--resume <thread id>] [--fork] [--image <path>]
 *        [--instructions <text>] [--tool-server name=url] [--record <file.jsonl>]
 *   node src/host/sessions/drivers/codex/harness.ts session --cwd <dir> [--hold <ms>] [--tool-server name=url]
 *   node src/host/sessions/drivers/codex/harness.ts generate --purpose threadTitle --input "..."
 *
 * A real turn spends the signed-in plan: keep prompts to one line.
 * `--record` writes the wire, sanitized, for replay tests.
 */

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { GeneratePurpose } from '../../../../shared/sessions.ts';
import type { DriverEvent, DriverSession } from '../../driver.ts';
import { CodexDriver } from './index.ts';
import { maskSecrets, WireSanitizer } from './sanitize.ts';

const argv = process.argv.slice(2);
const command = argv[0] ?? 'probe';
const { values } = parseArgs({
  args: argv.slice(1),
  options: {
    cwd: { type: 'string' },
    prompt: { type: 'string' },
    next: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    approval: { type: 'string' },
    sandbox: { type: 'string' },
    answer: { type: 'string', default: '' },
    'interrupt-after': { type: 'string' },
    steer: { type: 'string' },
    'steer-after': { type: 'string' },
    resume: { type: 'string' },
    fork: { type: 'boolean', default: false },
    image: { type: 'string' },
    instructions: { type: 'string' },
    'tool-server': { type: 'string' },
    record: { type: 'string' },
    purpose: { type: 'string', default: 'threadTitle' },
    input: { type: 'string', default: '' },
    hold: { type: 'string', default: '0' },
  },
});

const started = Date.now();
const print = (value: unknown) =>
  process.stdout.write(
    `${maskSecrets(JSON.stringify({ t: Date.now() - started, ...(value as object) }))}\n`,
  );

const cwd = resolve(values.cwd ?? process.cwd());
const record = values.record ? resolve(values.record) : null;
if (record) {
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, '');
}
const toolServers = values['tool-server']
  ? values['tool-server'].split(',').map((entry) => {
      const [name = 'tools', url = ''] = entry.split('=');
      return { name, url, headers: { Authorization: 'Bearer harness-token' } };
    })
  : [];
const paths = {
  replace: [
    [cwd, 'C:\\work\\project'],
    [homedir(), 'C:\\Users\\person'],
    [tmpdir(), 'C:\\Temp'],
  ] as const,
};
const sanitizer = new WireSanitizer(paths, new Set(toolServers.map((server) => server.name)));

const log = (level: string) => (message: string, fields?: Record<string, unknown>) =>
  process.stderr.write(
    `${maskSecrets(`[${level}] ${message} ${fields ? JSON.stringify(fields) : ''}`)}\n`,
  );

const driver = new CodexDriver({
  cacheDir: join(tmpdir(), 'complot-codex-harness'),
  executableOverride: process.env.CODEX_EXECUTABLE ?? null,
  log: { debug: () => undefined, info: log('info'), warn: log('warn'), error: log('error') },
  clientVersion: '0.0.0-harness',
  ...(record
    ? {
        onWire: (direction: 'in' | 'out', line: string, conn: number) => {
          const msg = sanitizer.message(conn, direction, JSON.parse(line));
          if (msg) appendFileSync(record, `${JSON.stringify({ conn, dir: direction, msg })}\n`);
        },
      }
    : {}),
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function runTurn(): Promise<void> {
  const answers = values.answer.split(',').filter(Boolean);
  const controls: Record<string, string> = {};
  if (values.model) controls.model = values.model;
  if (values.effort) controls.effort = values.effort;
  if (values.approval) controls.approvalPolicy = values.approval;
  if (values.sandbox) controls.sandbox = values.sandbox;

  let ended: (() => void) | null = null;
  const turnEnded = () => new Promise<void>((done) => (ended = done));
  let firstDelta: (() => void) | null = null;
  const deltaSeen = new Promise<void>((done) => (firstDelta = done));

  const session: DriverSession = await driver.open({
    cwd,
    env: {},
    controls,
    resume: values.resume ?? null,
    fork: values.fork,
    instructions: values.instructions ?? null,
    toolServers,
    additionalDirectories: [],
    onEvent(event: DriverEvent) {
      print({ event });
      if (event.type === 'text' || event.type === 'reasoning' || event.type === 'tool')
        firstDelta?.();
      if (event.type === 'turnEnded' || event.type === 'closed') ended?.();
    },
    async onRequest(request, signal) {
      print({ request });
      const choiceId = answers.shift() ?? 'decline';
      if (signal.aborted) throw new DOMException('aborted', 'AbortError');
      print({ answer: choiceId });
      return { choiceId, text: null, picks: {} };
    },
  });

  if (command === 'session') {
    print({ pid: process.pid });
    await sleep(Number(values.hold));
    await session.close();
    return;
  }

  const prompts = [values.prompt, values.next].filter((prompt): prompt is string =>
    Boolean(prompt),
  );
  for (const [index, prompt] of prompts.entries()) {
    const done = turnEnded();
    await session.send({
      text: prompt,
      attachments:
        index === 0 && values.image
          ? [{ kind: 'image', path: resolve(values.image), name: 'image' }]
          : [],
    });
    print({ sent: index });
    if (index === 0 && values.steer) {
      await sleep(Number(values['steer-after'] ?? 0));
      await deltaSeen;
      await session.steer?.({ text: values.steer, attachments: [] });
      print({ steered: true });
    }
    if (index === 0 && values['interrupt-after']) {
      await deltaSeen;
      await sleep(Number(values['interrupt-after']));
      await session.interrupt();
      print({ interrupted: true });
    }
    await done;
  }
  await session.close();
}

async function main(): Promise<void> {
  try {
    switch (command) {
      case 'probe':
        print({ probe: await driver.probe() });
        break;
      case 'controls':
        print({ controls: await driver.controls(values.model ? { model: values.model } : {}) });
        break;
      case 'limits':
        print({ limits: await driver.limits() });
        break;
      case 'turn':
      case 'session':
        await runTurn();
        break;
      case 'generate':
        print({
          generated: await driver.generate({
            purpose: values.purpose as GeneratePurpose,
            input: values.input,
            cwd: null,
          }),
        });
        break;
      default:
        process.stderr.write(`Unknown command: ${command}\n`);
        process.exitCode = 2;
    }
  } catch (error) {
    process.stderr.write(
      `${maskSecrets(error instanceof Error ? error.message : String(error))}\n`,
    );
    process.exitCode = 1;
  } finally {
    await driver.dispose();
  }
}

await main();
