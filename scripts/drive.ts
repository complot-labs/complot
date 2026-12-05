/**
 * Runs one turn through the session engine with an installed tool and prints
 * the thread's items. Each run starts and stops a whole host, so continuing a
 * thread also checks resume after a restart.
 *
 *   pnpm drive -- --provider claude --cwd <dir> "prompt"
 *     --data <dir>       data folder, inside .tmp/ (default: a new one in .tmp/drive)
 *     --thread <id>      continue this thread of the data folder
 *     --model <id>  --effort <level>  --mode <permission mode>
 *     --answer <id>      the choice for approval requests (default: allow)
 *     --interrupt        stop the turn at its first output
 *     --record <file>    write the tool's stream, without personal data, as a fixture
 *
 * Demo driver: COMPLOT_DEMO_DRIVER=1 pnpm drive -- --provider demo --cwd . "all"
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

type Entry = typeof import('./lib/drive-entry.ts');
type Item = import('../src/shared/sessions.ts').Item;
type Thread = import('../src/shared/sessions.ts').Thread;
type Logger = import('../src/node/log.ts').Logger;

const argv = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string', default: 'claude' },
    cwd: { type: 'string' },
    data: { type: 'string' },
    thread: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    mode: { type: 'string' },
    answer: { type: 'string', default: 'allow' },
    interrupt: { type: 'boolean', default: false },
    record: { type: 'string' },
  },
  allowPositionals: true,
});

const root = resolve(import.meta.dirname, '..');
const prompt = positionals.join(' ').trim();
if (prompt === '' || values.cwd === undefined) {
  process.stderr.write('Usage: pnpm drive -- --provider claude --cwd <dir> "prompt"\n');
  process.exit(2);
}
const scratch = join(root, '.tmp');
mkdirSync(join(scratch, 'drive'), { recursive: true });
const dataDir =
  values.data === undefined ? mkdtempSync(join(scratch, 'drive', 'run-')) : resolve(values.data);
if (relative(scratch, dataDir).startsWith('..')) {
  process.stderr.write('The data folder must be inside .tmp/ of this checkout.\n');
  process.exit(2);
}
mkdirSync(dataDir, { recursive: true });

const log: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: (message, fields) => process.stderr.write(`warn ${message} ${brief(fields)}\n`),
  error: (message, fields) => process.stderr.write(`error ${message} ${brief(fields)}\n`),
  child: () => log,
};

function brief(fields: unknown): string {
  if (fields === undefined) return '';
  return JSON.stringify(fields, (_key, value) =>
    value instanceof Error ? value.message : (value as unknown),
  );
}

// The app's source loads through Vite (no port, no file watcher), so its
// extensionless imports and lazy domain loaders work as in the app.
const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  root,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const entry = (await vite.ssrLoadModule(join(root, 'scripts/lib/drive-entry.ts'))) as Entry;

const recorded: import('./lib/drive-entry.ts').FixtureSession[] = [];
let toolVersion = 'unknown';
if (values.record !== undefined) {
  if (values.provider !== 'claude') {
    process.stderr.write('--record works with the claude provider only.\n');
    process.exit(2);
  }
  const deps = entry.claudeDeps;
  entry.setDriverLoadersForTests({
    ...entry.driverLoaders,
    claude: async () => ({
      default: (context) =>
        new entry.ClaudeDriver(context, {
          ...deps,
          loadSdk: async () => {
            const sdk = await deps.loadSdk();
            return {
              ...sdk,
              query: entry.recordingFactory(
                sdk.query,
                (session) => recorded.push(session),
                () => toolVersion,
              ),
            };
          },
        }),
    }),
  });
}

// Only the tool asked for is loaded: the others are not even looked at.
process.env.COMPLOT_PROVIDERS ??= values.provider;

const started = Date.now();
const kernel = await entry.startKernel({ dataDir, log });
const client = new entry.RpcClient<import('../src/shared/contract.ts').Contract>({
  timeoutMs: 120_000,
});
const [near, far] = entry.createMemoryTransportPair();
kernel.accept(far, { id: 'drive', kind: 'test' });
client.attach(near);

const stamp = () => `${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s`;

function line(item: Item): string {
  switch (item.kind) {
    case 'user':
      return `user      ${item.text}`;
    case 'text':
      return `text      ${item.text.replace(/\s+/g, ' ').slice(0, 300)}`;
    case 'reasoning':
      return `reasoning ${item.text.length} chars`;
    case 'tool':
      return `tool      ${item.tool.status.padEnd(7)} ${item.tool.category}/${item.tool.name} ${item.tool.title}${item.tool.parentItemId === null ? '' : ' (sub-agent)'}`;
    case 'plan':
      return `plan      ${item.steps.map((step) => `[${step.status}] ${step.text}`).join(' · ')}`;
    case 'request':
      return `request   ${item.request.type} ${item.request.state} "${item.request.title}" choices: ${item.request.choices.map((c) => `${c.id}=${c.label}`).join(' | ')}${item.request.answeredWith === null ? '' : ` -> ${item.request.answeredWith}`}`;
    case 'notice':
      return `notice    ${item.notice.level} ${item.notice.code}: ${item.notice.text}`;
    case 'turnEnd': {
      const s = item.summary;
      return `turnEnd   ${s.status} ${(s.durationMs / 1000).toFixed(1)}s model=${s.model} files=${s.filesChanged} +${s.added} -${s.removed}${s.error === null ? '' : ` error=${s.error}`}`;
    }
  }
}

let exitCode = 0;
try {
  const providers = await client.call('sessions.refreshProviders');
  const status = providers.find((p) => p.id === values.provider);
  if (status === undefined) throw new Error(`No provider "${values.provider}".`);
  toolVersion = status.version ?? 'unknown';
  process.stdout.write(
    `${stamp()} provider  ${status.name} ${status.version ?? ''} ${status.state}${status.reason === null ? '' : ` (${status.reason})`} plan=${status.account?.plan ?? '-'}\n`,
  );
  if (status.state !== 'ready') throw new Error('The provider is not ready.');

  let thread: Thread;
  if (values.thread !== undefined) {
    const found = await client.call('sessions.thread', { id: values.thread });
    if (found === null) throw new Error(`No thread ${values.thread} in ${dataDir}.`);
    thread = found;
  } else {
    const controls: Record<string, string> = {};
    if (values.model !== undefined) controls.model = values.model;
    if (values.effort !== undefined) controls.effort = values.effort;
    if (values.mode !== undefined) controls.permissionMode = values.mode;
    thread = await client.call('sessions.createThread', {
      scope: { kind: 'scratch' },
      cwd: resolve(values.cwd),
      providerId: values.provider,
      controls,
      title: null,
      instructions: null,
    });
  }
  process.stdout.write(
    `${stamp()} thread    ${thread.id} controls=${JSON.stringify(thread.controls)}\n`,
  );

  let turnId: string | null = null;
  // The title is written once, after the first completed turn; it can land
  // before the turn's last items reach this script.
  let titled = thread.titleSource !== 'placeholder';
  let onTitled: (() => void) | null = null;
  client.on('sessions.threadChanged', (changed) => {
    if (changed.id !== thread.id || changed.titleSource === 'placeholder') return;
    titled = true;
    onTitled?.();
  });
  let interrupted = false;
  const done = new Promise<void>((resolveDone) => {
    client.on('sessions.itemsChanged', (change) => {
      if (change.threadId !== thread.id) return;
      for (const op of change.ops) {
        if (op.op === 'append') {
          if (values.interrupt && !interrupted && turnId !== null) {
            interrupted = true;
            process.stdout.write(`${stamp()} (interrupting)\n`);
            void client.call('sessions.interrupt', { threadId: thread.id });
          }
          continue;
        }
        const item = op.item;
        if (op.op === 'add' || item.kind !== 'text') {
          process.stdout.write(`${stamp()} ${op.op === 'add' ? '+' : '~'} ${line(item)}\n`);
        }
        if (item.kind === 'request' && item.request.state === 'pending') {
          const choice =
            item.request.choices.find((c) => c.id === values.answer) ??
            item.request.choices.find((c) => c.role === 'allow');
          const picks: Record<string, string[]> = {};
          for (const question of item.request.questions) {
            const first = question.options[0];
            if (first !== undefined) picks[question.id] = [first.id];
          }
          void client.call('sessions.answer', {
            threadId: thread.id,
            requestId: item.request.id,
            answer: { choiceId: choice?.id ?? null, text: null, picks },
          });
        }
        if (item.kind === 'turnEnd' && item.turnId === turnId) resolveDone();
      }
    });
  });
  await new Promise((r) => setTimeout(r, 0));
  const sent = await client.call('sessions.send', {
    threadId: thread.id,
    text: prompt,
    attachments: [],
    whenBusy: 'queue',
  });
  turnId = sent.turnId;
  await done;
  if (!titled) {
    await new Promise<void>((resolveTitle) => {
      const timer = setTimeout(resolveTitle, 35_000);
      onTitled = () => {
        clearTimeout(timer);
        resolveTitle();
      };
    });
  }
  const after = await client.call('sessions.thread', { id: thread.id });
  process.stdout.write(
    `${stamp()} thread    ${after?.state} title="${after?.title}" (${after?.titleSource}) context=${JSON.stringify(after?.context)}\n`,
  );
  const limits = await client.call('sessions.limits');
  for (const entry of limits.filter((l) => l.providerId === values.provider)) {
    process.stdout.write(
      `${stamp()} limits    ${entry.state} ${entry.windows.map((w) => `${w.label || w.id}=${w.usedPercent}%`).join(' ')}${entry.unavailable === null ? '' : ` (${entry.unavailable})`}\n`,
    );
  }
  process.stdout.write(
    `\nContinue with: --data ${relative(root, dataDir)} --thread ${thread.id}\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  exitCode = 1;
} finally {
  await kernel.stop();
  await vite.close();
}

if (values.record !== undefined) {
  const file = resolve(values.record);
  mkdirSync(dirname(file), { recursive: true });
  const replace: Record<string, string> = {
    [resolve(values.cwd)]: '<cwd>',
    [dataDir]: '<data>',
    [tmpdir()]: '<temp>',
    [homedir()]: '<home>',
  };
  const sessions = recorded
    .filter((session) => session.turns.length > 0)
    .map((session) => entry.sanitize(session, replace));
  writeFileSync(file, `${JSON.stringify(sessions, null, 2)}\n`);
  process.stdout.write(`Recorded ${sessions.length} session(s) to ${relative(root, file)}\n`);
}
process.exit(exitCode);
