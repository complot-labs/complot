/**
 * Fixtures for the thread gallery. The shapes are the engine's
 * (`shared/sessions`), and the tool names, model names and request choices are
 * the ones the demo tool emits (`COMPLOT_DEMO_DRIVER=1 pnpm drive -- --provider
 * demo --cwd . "all"`). The content is a small, believable project.
 */
import type {
  Attachment,
  Item,
  Notice,
  PersonRequest,
  PlanStep,
  QueuedMessage,
  ToolCall,
  ToolCategory,
  ToolDetail,
  TurnSummary,
} from '../../../shared/sessions';

/** A fixed moment, so screenshots do not change with the clock. */
export const T0 = Date.UTC(2026, 10, 30, 14, 5, 0);
export const CWD = 'C:\\work\\demo-app';

const ESC = '\u001b';
const dim = (text: string): string => `${ESC}[2m${text}${ESC}[22m`;
const green = (text: string): string => `${ESC}[32m${text}${ESC}[39m`;
const red = (text: string): string => `${ESC}[31m${text}${ESC}[39m`;
const yellow = (text: string): string => `${ESC}[33m${text}${ESC}[39m`;
const bold = (text: string): string => `${ESC}[1m${text}${ESC}[22m`;

// ── Content ────────────────────────────────────────────────────────────────

export const PATCH_GREET = `--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,8 +1,11 @@ export interface User
 export interface User {
   id: string;
-  name: string;
+  name?: string;
 }

+const FALLBACK_NAME = 'there';
+
 export function greet(user: User): string {
-  return \`Hello, \${user.name}!\`;
+  const name = user.name?.trim();
+  return \`Hello, \${name || FALLBACK_NAME}!\`;
 }
`;

export const PATCH_CONFIG = `--- a/src/config.ts
+++ b/src/config.ts
@@ -4,6 +4,14 @@ export interface AppConfig
   locale: string;
   /** Shown in the window title. */
   productName: string;
+  /** Used in the greeting when a user has no name. */
+  fallbackName: string;
 }

+export const DEFAULTS: AppConfig = {
+  locale: 'en',
+  productName: 'Demo App',
+  fallbackName: 'there',
+};
+
 export function loadConfig(path: string): AppConfig {
@@ -31,7 +39,7 @@ export function loadConfig(path: string): AppConfig
   const parsed = JSON.parse(raw) as Partial<AppConfig>;
-  return { locale: 'en', productName: 'Demo App', ...parsed };
+  return { ...DEFAULTS, ...parsed };
 }
`;

export const PATCH_GREET_CONFIG = `--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,11 +1,11 @@ export interface User
+import type { AppConfig } from './config';
+
 export interface User {
   id: string;
   name?: string;
 }

-const FALLBACK_NAME = 'there';
-
-export function greet(user: User): string {
+export function greet(user: User, config: Pick<AppConfig, 'fallbackName'>): string {
   const name = user.name?.trim();
-  return \`Hello, \${name || FALLBACK_NAME}!\`;
+  return \`Hello, \${name || config.fallbackName}!\`;
 }
`;

export const TEST_PASS = `${dim('> demo-app@0.4.1 test')}
${dim('> node --test')}

${green('✔')} greets a user by name ${dim('(1.2ms)')}
${green('✔')} falls back when the name is missing ${dim('(0.4ms)')}
${green('✔')} falls back when the name is only spaces ${dim('(0.3ms)')}
${green('✔')} trims the name ${dim('(0.3ms)')}
${green('✔')} loads the config with defaults ${dim('(2.8ms)')}
${dim('ℹ tests 11')}
${dim('ℹ suites 3')}
${bold(green('ℹ pass 11'))}
${dim('ℹ fail 0')}
${dim('ℹ duration_ms 184.6')}
`;

export const TEST_FAIL = `${dim('> demo-app@0.4.1 test')}
${dim('> node --test')}

${green('✔')} greets a user by name ${dim('(1.1ms)')}
${green('✔')} falls back when the name is missing ${dim('(0.4ms)')}
${red('✖ uses the fallback from the config')} ${dim('(2.4ms)')}
  ${red('AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:')}
  ${green('+ actual')} ${red('- expected')}

  ${green("+ 'Hello, there!'")}
  ${red("- 'Hello, friend!'")}
      ${dim('at TestContext.<anonymous> (file:///C:/work/demo-app/src/greet.test.ts:27:10)')}
      ${dim('at Test.runInAsyncScope (node:async_hooks:211:14)')}

${green('✔')} loads the config with defaults ${dim('(2.6ms)')}
${dim('ℹ tests 12')}
${dim('ℹ pass 11')}
${bold(red('ℹ fail 1'))}
${dim('ℹ duration_ms 201.3')}
`;

const GIT_STATUS = `On branch fix/greeting-fallback
Changes not staged for commit:
  (use "git add <file>..." to update what will be committed)
	${red('modified:   src/greet.ts')}

Untracked files:
	${red('notes/greeting.md')}

no changes added to commit
`;

/** A build log long enough to be cut at the head. */
export const BUILD_LOG = [
  dim('> demo-app@0.4.1 build'),
  dim('> node scripts/build.mjs --target desktop'),
  '',
  ...Array.from({ length: 260 }, (_, index) => {
    const file = [
      'src/app.ts',
      'src/greet.ts',
      'src/config.ts',
      'src/routes/home.ts',
      'src/routes/settings.ts',
      'src/ui/button.ts',
      'src/ui/dialog.ts',
      'src/store/session.ts',
    ][index % 8];
    return `${dim(`[${String(index + 1).padStart(3, ' ')}/260]`)} compiled ${file} ${dim(`${(index * 7) % 40}ms`)}`;
  }),
  yellow('warning: src/ui/dialog.ts(42,7) "onDismiss" is declared but never used'),
  '',
  `${green('✔')} built in 6.82s ${dim('(out/desktop, 1.4 MB)')}`,
  '',
].join('\n');

export const ANSWER_CAUSE = `\`greet\` builds its string straight from \`user.name\` and never checks it, so a user without a name becomes the text "undefined":

\`\`\`ts
export function greet(user: User): string {
  return \`Hello, \${user.name}!\`;
}
\`\`\`

It is called from three places (src/app.ts:18, src/routes/home.ts:9 and src/routes/settings.ts:31), and all three pass users that come from the session store, where \`name\` is optional. I will fix it in \`greet\` itself so no caller has to change.`;

export const ANSWER_FIX = `Fixed. The greeting now falls back to "Hello, there!" when the name is missing or blank.

## What changed

- \`User.name\` is optional in the type, which is what the session store already returns.
- \`greet\` trims the name and uses a fallback when nothing is left.
- No caller had to change.

| Input | Before | After |
| --- | --- | --- |
| \`{ name: 'Ada' }\` | Hello, Ada! | Hello, Ada! |
| \`{ name: '  ' }\` | Hello,   ! | Hello, there! |
| \`{}\` | Hello, undefined! | Hello, there! |

The tests pass (11 of 11). The fallback word lives in one constant, \`FALLBACK_NAME\` in src/greet.ts:6, if you would like a different one.`;

export const ANSWER_CONFIG = `The fallback is now a setting. \`fallbackName\` sits next to \`locale\` and \`productName\` in the config, and \`greet\` takes it as a second argument.

One test failed on the first run: it still expected the old constant. I updated it to pass a config, and the suite is green again.

> The three callers already had the config in scope, so the change at each call site is one argument.

### The new shape

\`\`\`ts
import { readFileSync } from 'node:fs';

export interface AppConfig {
  /** A language tag such as "en" or "es". */
  locale: string;
  /** Shown in the window title. */
  productName: string;
  /** Used in the greeting when a user has no name. */
  fallbackName: string;
}

export const DEFAULTS: AppConfig = {
  locale: 'en',
  productName: 'Demo App',
  fallbackName: 'there',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function loadConfig(path: string): AppConfig {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    // No file is not an error: the defaults are a complete config.
    return DEFAULTS;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new TypeError(\`\${path} must hold a JSON object\`);
  }
  const config = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof AppConfig)[]) {
    const value = parsed[key];
    if (typeof value === 'string' && value.trim() !== '') config[key] = value;
  }
  return config;
}
\`\`\`

Two things you may want next:

1. Document the setting in [the configuration guide](https://example.com/docs/configuration).
2. Decide whether the fallback should be translated. Today it is one word for every locale.`;

const ANSWER_SHORT = `That log is the dev server restarting after each save. The warning about \`onDismiss\` is unrelated to the greeting; it has been there since the dialog was added.`;

const PASTED_LOG = `Here is what the terminal printed when I ran it locally. Does any of this matter?

[14:21:07] starting dev server on http://localhost:5173/
[14:21:08] watching src/**/*.ts
[14:21:12] change src/greet.ts
[14:21:12] rebuilding...
[14:21:13] rebuilt in 412ms
[14:21:13] warning: src/ui/dialog.ts(42,7) "onDismiss" is declared but never used
[14:21:19] change src/config.ts
[14:21:19] rebuilding...
[14:21:20] rebuilt in 388ms
[14:21:20] warning: src/ui/dialog.ts(42,7) "onDismiss" is declared but never used
[14:21:31] change src/greet.test.ts
[14:21:31] rebuilding...
[14:21:32] rebuilt in 402ms
[14:21:32] warning: src/ui/dialog.ts(42,7) "onDismiss" is declared but never used
[14:21:40] page reload src/routes/home.ts`;

export const REASONING_1 = `The greeting comes from src/greet.ts. Before changing anything I should read it and see who calls it: if callers already guard against a missing name, the bug is somewhere else.`;

export const PLAN_TEXT = `## Plan

1. Add \`fallbackName\` to \`AppConfig\` with a default of "there".
2. Pass the config into \`greet\` from its three callers.
3. Update the test that expects the old constant, then run the suite.

Nothing outside \`src/\` changes.`;

// ── Builder ────────────────────────────────────────────────────────────────

interface ToolOptions {
  /** How long the call took. */
  readonly ms?: number;
  readonly status?: ToolCall['status'];
  readonly parent?: string | null;
}

/** Writes a thread the way a tool would emit it: in order, with a clock that moves. */
export class Script {
  readonly items: Item[] = [];
  private seq = 0;
  private turn = 0;
  private turnId: string | null = null;
  clock: number;

  constructor(
    private readonly prefix = 'i',
    start = T0,
  ) {
    this.clock = start;
  }

  private base(): { id: string; seq: number; turnId: string | null; at: number } {
    const seq = this.seq++;
    return { id: `${this.prefix}${seq}`, seq, turnId: this.turnId, at: this.clock };
  }

  wait(ms: number): this {
    this.clock += ms;
    return this;
  }

  user(text: string, attachments: readonly Attachment[] = []): this {
    this.turn++;
    this.turnId = `${this.prefix}-turn-${this.turn}`;
    this.clock += 40_000;
    this.items.push({ ...this.base(), kind: 'user', text, attachments });
    this.clock += 900;
    return this;
  }

  text(text: string, streaming = false): this {
    this.items.push({ ...this.base(), kind: 'text', text, streaming });
    this.clock += 2400;
    return this;
  }

  reasoning(text: string, durationMs: number | null, streaming = false): this {
    this.items.push({ ...this.base(), kind: 'reasoning', text, streaming, durationMs });
    this.clock += durationMs ?? 0;
    return this;
  }

  tool(
    name: string,
    category: ToolCategory,
    title: string,
    detail: ToolDetail | null,
    options: ToolOptions = {},
  ): string {
    const status = options.status ?? 'done';
    const ms = options.ms ?? 180;
    const base = this.base();
    this.items.push({
      ...base,
      kind: 'tool',
      tool: {
        name,
        category,
        title,
        status,
        detail,
        startedAt: this.clock,
        endedAt: status === 'running' ? null : this.clock + ms,
        parentItemId: options.parent ?? null,
      },
    });
    if (status !== 'running') this.clock += ms;
    return base.id;
  }

  plan(steps: readonly PlanStep[]): this {
    this.items.push({ ...this.base(), kind: 'plan', steps });
    return this;
  }

  request(request: PersonRequest): this {
    this.items.push({ ...this.base(), kind: 'request', request });
    this.clock += 3000;
    return this;
  }

  notice(notice: Omit<Notice, 'resetsAt'> & { resetsAt?: number | null }, inTurn = true): this {
    const base = this.base();
    this.items.push({
      ...base,
      turnId: inTurn ? base.turnId : null,
      kind: 'notice',
      notice: { resetsAt: null, ...notice },
    });
    return this;
  }

  end(summary: Partial<TurnSummary> & { durationMs: number }): this {
    this.items.push({
      ...this.base(),
      kind: 'turnEnd',
      summary: {
        status: 'completed',
        model: 'Demo Deep',
        filesChanged: 0,
        added: 0,
        removed: 0,
        error: null,
        ...summary,
      },
    });
    this.turnId = null;
    return this;
  }
}

// ── Requests (the demo tool's own titles and choices) ──────────────────────

export function approval(
  id: string,
  command: string,
  state: PersonRequest['state'] = 'pending',
  answeredWith: string | null = null,
): PersonRequest {
  return {
    id,
    type: 'approval',
    title: `Run ${command}?`,
    detail: { type: 'command', command, cwd: CWD, output: '', truncated: false, exitCode: null },
    questions: [],
    choices: [
      { id: 'allow', label: 'Allow', role: 'allow' },
      { id: 'always', label: 'Always allow', role: 'allowAlways' },
      { id: 'deny', label: 'Deny', role: 'deny' },
    ],
    state,
    answeredWith,
  };
}

/** The other set of choices the demo tool offers: no "deny" at all, and a way out marked as such. */
export function decision(id: string, command: string): PersonRequest {
  return {
    id,
    type: 'approval',
    title: `Run ${command}?`,
    detail: { type: 'command', command, cwd: CWD, output: '', truncated: false, exitCode: null },
    questions: [],
    choices: [
      { id: 'accept', label: 'Allow', role: 'allow' },
      { id: 'acceptForSession', label: 'Allow for this session', role: 'allowAlways' },
      { id: 'cancel', label: 'Deny and stop', role: 'other', dismisses: true },
    ],
    state: 'pending',
    answeredWith: null,
  };
}

export function editApproval(id: string): PersonRequest {
  return {
    id,
    type: 'approval',
    title: 'Edit src/config.ts?',
    detail: { type: 'edit', path: 'src/config.ts', added: 8, removed: 1, patch: PATCH_CONFIG },
    questions: [],
    choices: [
      { id: 'allow', label: 'Allow', role: 'allow' },
      { id: 'always', label: 'Always allow', role: 'allowAlways' },
      { id: 'deny', label: 'Deny', role: 'deny' },
    ],
    state: 'pending',
    answeredWith: null,
  };
}

export function question(id: string): PersonRequest {
  return {
    id,
    type: 'question',
    title: 'A question',
    detail: null,
    questions: [
      {
        id: 'color',
        prompt: 'Which color should the button be?',
        options: [
          { id: 'blue', label: 'Blue', hint: 'Matches the accent' },
          { id: 'gray', label: 'Gray', hint: null },
        ],
        multiple: false,
        allowText: true,
      },
    ],
    choices: [],
    state: 'pending',
    answeredWith: null,
  };
}

export function questions(id: string): PersonRequest {
  return {
    id,
    type: 'question',
    title: 'Two things before I continue',
    detail: null,
    questions: [
      {
        id: 'callers',
        prompt: 'Which callers should pass the new setting?',
        options: [
          { id: 'app', label: 'src/app.ts', hint: 'The window title' },
          { id: 'home', label: 'src/routes/home.ts', hint: 'The home page' },
          { id: 'settings', label: 'src/routes/settings.ts', hint: null },
        ],
        multiple: true,
        allowText: false,
      },
      {
        id: 'word',
        prompt: 'What should the default fallback be?',
        options: [
          { id: 'there', label: 'there', hint: 'As it is today' },
          { id: 'friend', label: 'friend', hint: null },
        ],
        multiple: false,
        allowText: true,
      },
    ],
    choices: [],
    state: 'pending',
    answeredWith: null,
  };
}

export function secret(id: string): PersonRequest {
  return {
    id,
    type: 'question',
    title: 'Access token',
    detail: null,
    questions: [
      {
        id: 'token',
        prompt: 'Paste the access token for the package registry.',
        options: [],
        multiple: false,
        allowText: true,
        secret: true,
      },
    ],
    choices: [],
    state: 'pending',
    answeredWith: null,
  };
}

export function planReview(id: string): PersonRequest {
  return {
    id,
    type: 'plan',
    title: 'Ready to make these changes?',
    detail: { type: 'generic', input: PLAN_TEXT, output: null },
    questions: [],
    choices: [
      { id: 'allow', label: 'Start', role: 'allow' },
      { id: 'deny', label: 'Keep planning', role: 'deny' },
    ],
    state: 'pending',
    answeredWith: null,
  };
}

export function settled(
  request: PersonRequest,
  answeredWith: string | null,
  state: PersonRequest['state'] = 'answered',
): PersonRequest {
  return { ...request, state, answeredWith };
}

// ── Notices ────────────────────────────────────────────────────────────────

export const NOTICES = {
  config: {
    level: 'warn',
    code: 'configWarning',
    text: 'The setting "review.autoApprove" in demo.config.json is not known and was ignored.',
  },
  tier: {
    level: 'info',
    code: 'serviceTier',
    text: 'This session runs on the standard service tier.',
  },
  sandbox: {
    level: 'warn',
    code: 'sandboxNotReady',
    text: 'The sandbox is not set up yet, so commands run without it.',
    action: { label: 'Set up the sandbox', command: 'demo sandbox setup' },
  },
  compacted: {
    level: 'info',
    code: 'compacted',
    text: 'Earlier messages were compacted to free up context',
  },
  model: { level: 'info', code: 'modelChanged', text: 'The model changed to Demo Swift.' },
  limitWarning: {
    level: 'warn',
    code: 'limitWarning',
    text: 'You have used 85% of the 5-hour limit.',
  },
  limitReached: {
    level: 'warn',
    code: 'limitReached',
    text: 'You have reached the 5-hour limit.',
    resetsAt: T0 + 2 * 3_600_000 + 40 * 60_000,
  },
  exited: {
    level: 'error',
    code: 'processExited',
    text: 'The demo tool exited unexpectedly (code 1). Send a message to start it again.',
  },
  interrupted: { level: 'info', code: 'interrupted', text: 'You stopped this turn.' },
  failed: {
    level: 'error',
    code: 'failed',
    text: 'The connection to the demo tool was lost while it was answering.',
  },
} as const satisfies Record<string, Omit<Notice, 'resetsAt'> & { resetsAt?: number }>;

export const QUEUED: readonly QueuedMessage[] = [
  { id: 'q1', text: 'After that, add a line about the setting to the README.', attachments: [] },
  { id: 'q2', text: 'And bump the version to 0.4.2.', attachments: [] },
];

export const ATTACHMENTS: readonly Attachment[] = [
  {
    kind: 'selection',
    path: 'src/greet.ts',
    startLine: 6,
    endLine: 6,
    text: "const FALLBACK_NAME = 'there';",
    note: 'This should come from the config, next to locale.',
  },
  { kind: 'image', path: `${CWD}\\shots\\greeting.png`, name: 'greeting.png' },
  { kind: 'file', path: `${CWD}\\notes\\greeting.md`, name: 'greeting.md' },
];

// ── The conversation ───────────────────────────────────────────────────────

const command = (
  text: string,
  output: string,
  exitCode: number | null = 0,
  truncated = false,
): ToolDetail => ({ type: 'command', command: text, cwd: CWD, output, truncated, exitCode });

export type Ending = 'done' | 'running' | 'waiting';

/** A whole session: opening notices, turns of every kind, and one of three endings. */
export function conversation(ending: Ending = 'done'): Item[] {
  const s = new Script('c');
  s.notice(NOTICES.config, false).notice(NOTICES.tier, false).notice(NOTICES.sandbox, false);

  // Turn 1: find and fix.
  s.user(
    'The greeting says "Hello, undefined!" when a user has no name. Can you find out why and fix it?',
  );
  s.reasoning(REASONING_1, 4200);
  s.tool('Read', 'read', 'src/greet.ts', { type: 'read', path: 'src/greet.ts' });
  s.tool('Grep', 'search', 'greet(', { type: 'search', query: 'greet(', matches: 3 }, { ms: 240 });
  s.text(ANSWER_CAUSE);
  s.plan([
    { text: 'Make the name optional in the User type', status: 'done' },
    { text: 'Fall back when the name is missing or blank', status: 'done' },
    { text: 'Run the tests', status: 'done' },
  ]);
  s.tool(
    'Edit',
    'edit',
    'src/greet.ts',
    { type: 'edit', path: 'src/greet.ts', added: 5, removed: 2, patch: PATCH_GREET },
    { ms: 320 },
  );
  s.tool('Bash', 'command', 'npm test', command('npm test', TEST_PASS), { ms: 4100 });
  s.text(ANSWER_FIX);
  s.end({ durationMs: 48_000, filesChanged: 1, added: 5, removed: 2 });

  // Turn 2: a wider change, with an approval, a failure on the way, a sub-agent.
  s.user('Good. Now make the fallback a setting instead of a constant.', ATTACHMENTS);
  s.request(settled(approval('c-ask-1', 'git status'), 'allow'));
  s.tool('Bash', 'command', 'git status', command('git status', GIT_STATUS), { ms: 210 });
  s.tool(
    'Edit',
    'edit',
    'src/config.ts',
    { type: 'edit', path: 'src/config.ts', added: 8, removed: 1, patch: PATCH_CONFIG },
    { ms: 300 },
  );
  s.tool(
    'Edit',
    'edit',
    'src/greet.ts',
    { type: 'edit', path: 'src/greet.ts', added: 4, removed: 5, patch: PATCH_GREET_CONFIG },
    { ms: 280 },
  );
  s.tool('Bash', 'command', 'npm test', command('npm test', TEST_FAIL, 1), {
    ms: 3900,
    status: 'failed',
  });
  s.tool(
    'Edit',
    'edit',
    'src/greet.test.ts',
    { type: 'edit', path: 'src/greet.test.ts', added: 6, removed: 2, patch: null },
    { ms: 260 },
  );
  const agent = s.tool(
    'Agent',
    'agent',
    'Check the other callers',
    {
      type: 'generic',
      input: JSON.stringify({
        task: 'Check the other callers',
        files: ['src/app.ts', 'src/routes'],
      }),
      output: 'All three callers pass the config. No other use of FALLBACK_NAME is left.',
    },
    { ms: 9400 },
  );
  s.tool('Read', 'read', 'src/app.ts', { type: 'read', path: 'src/app.ts' }, { parent: agent });
  s.tool(
    'Grep',
    'search',
    'FALLBACK_NAME',
    { type: 'search', query: 'FALLBACK_NAME', matches: 0 },
    { parent: agent },
  );
  s.tool('Bash', 'command', 'npm test', command('npm test', TEST_PASS), { ms: 4000 });
  s.tool(
    'WebFetch',
    'fetch',
    'https://example.com/docs/configuration',
    { type: 'fetch', url: 'https://example.com/docs/configuration' },
    { ms: 1300 },
  );
  s.text(ANSWER_CONFIG);
  s.end({ durationMs: 92_000, filesChanged: 3, added: 18, removed: 8 });

  s.notice(NOTICES.compacted, false);

  // Turn 3: a long pasted message, a short answer, another model.
  s.notice(NOTICES.model, false);
  s.user(PASTED_LOG);
  s.text(ANSWER_SHORT);
  s.end({ durationMs: 6200, model: 'Demo Swift' });

  // Turn 4: the person stopped it.
  s.user('Run the full build and tell me how large the output is.');
  s.tool(
    'Bash',
    'command',
    'npm run build',
    command('npm run build', BUILD_LOG.split('\n').slice(0, 120).join('\n'), null, false),
    { ms: 21_000, status: 'failed' },
  );
  s.notice(NOTICES.interrupted);
  s.end({ durationMs: 23_000, status: 'interrupted', model: 'Demo Swift' });

  // Turn 5: it failed by itself.
  s.user('Try the build again.');
  s.tool(
    'Bash',
    'command',
    'npm run build',
    command('npm run build', BUILD_LOG.split('\n').slice(0, 14).join('\n'), null, false),
    { ms: 2900, status: 'failed' },
  );
  s.notice(NOTICES.failed);
  s.end({
    durationMs: 3100,
    status: 'failed',
    model: 'Demo Swift',
    error: 'The connection to the demo tool was lost while it was answering.',
  });

  if (ending === 'done') {
    s.user('One more time, please.');
    s.tool('Bash', 'command', 'npm run build', command('npm run build', BUILD_LOG, 0, true), {
      ms: 7100,
    });
    s.text(
      'The build passes. The output is `out/desktop`, 1.4 MB in total; the largest file is `app.js` at 0.9 MB. One warning remains, in src/ui/dialog.ts:42, about an unused `onDismiss`.',
    );
    s.end({ durationMs: 11_400, model: 'Demo Swift' });
    s.notice(NOTICES.limitWarning, false);
    return s.items;
  }

  s.user('One more time, please. Then open the page and check the greeting.');
  s.reasoning(
    'The build was interrupted before. I will run it again, then start the dev server.',
    2100,
  );
  s.tool('Bash', 'command', 'npm run build', command('npm run build', BUILD_LOG, 0, true), {
    ms: 7100,
  });
  s.plan([
    { text: 'Build the app', status: 'done' },
    { text: 'Open the page in the browser', status: 'active' },
    { text: 'Check the greeting with and without a name', status: 'pending' },
  ]);
  if (ending === 'waiting') {
    s.request(decision('c-ask-2', 'npm run dev'));
    return s.items;
  }
  s.tool(
    'browser_open',
    'browser',
    'http://localhost:5173/',
    { type: 'generic', input: '{"url":"http://localhost:5173/"}', output: null },
    { status: 'running' },
  );
  return s.items;
}

/** Varied answers for a very long thread: realistic length, every block type now and then. */
const LONG_ANSWERS: readonly string[] = [
  ANSWER_FIX,
  ANSWER_CAUSE,
  ANSWER_SHORT,
  'Done. I renamed `loadConfig` to `readConfig` in src/config.ts:22 and updated its four callers. Nothing else referred to the old name.',
  ANSWER_CONFIG,
  `The slow start comes from reading the config twice: once in src/app.ts:12 and again in src/store/session.ts:8.

- The first read is needed: it decides the window title.
- The second one can take the config as an argument instead.

I moved the read to one place and passed the result down. Startup went from 310 ms to 190 ms on this machine.`,
];

const LONG_ASKS: readonly string[] = [
  'Why does the app read the config twice on startup?',
  'Rename loadConfig to readConfig everywhere.',
  'Add a test for a blank name.',
  'The settings page shows the wrong greeting after I change the fallback. Can you look?',
  'Make the dialog close on Escape.',
  'What is left to do before we can ship 0.4.2?',
];

/** A thread of about `count` items: turn after turn of reading, editing, testing and answering. */
export function longThread(count: number): Item[] {
  const s = new Script('L', T0 - 6 * 3_600_000);
  let turn = 0;
  while (s.items.length < count) {
    const n = turn++;
    s.user(LONG_ASKS[n % LONG_ASKS.length] as string);
    if (n % 3 === 0) s.reasoning(REASONING_1, 2000 + (n % 5) * 900);
    s.tool('Read', 'read', 'src/greet.ts', { type: 'read', path: 'src/greet.ts' });
    s.tool(
      'Grep',
      'search',
      'greet(',
      { type: 'search', query: 'greet(', matches: 3 + (n % 4) },
      { ms: 200 + (n % 7) * 30 },
    );
    if (n % 2 === 0) s.text(LONG_ANSWERS[(n + 1) % LONG_ANSWERS.length] as string);
    s.tool(
      'Edit',
      'edit',
      n % 2 === 0 ? 'src/greet.ts' : 'src/config.ts',
      {
        type: 'edit',
        path: n % 2 === 0 ? 'src/greet.ts' : 'src/config.ts',
        added: 5 + (n % 9),
        removed: 2 + (n % 3),
        patch: n % 2 === 0 ? PATCH_GREET : PATCH_CONFIG,
      },
      { ms: 300 },
    );
    const failed = n % 7 === 3;
    s.tool(
      'Bash',
      'command',
      'npm test',
      command('npm test', failed ? TEST_FAIL : TEST_PASS, failed ? 1 : 0),
      { ms: 3600 + (n % 6) * 250, status: failed ? 'failed' : 'done' },
    );
    if (failed) {
      s.tool(
        'Edit',
        'edit',
        'src/greet.test.ts',
        { type: 'edit', path: 'src/greet.test.ts', added: 6, removed: 2, patch: null },
        { ms: 260 },
      );
      s.tool('Bash', 'command', 'npm test', command('npm test', TEST_PASS), { ms: 3900 });
    }
    s.text(LONG_ANSWERS[n % LONG_ANSWERS.length] as string);
    s.end({
      durationMs: 31_000 + (n % 11) * 4100,
      model: n % 4 === 0 ? 'Demo Swift' : 'Demo Deep',
      filesChanged: 1 + (n % 3),
      added: 5 + (n % 9),
      removed: 2 + (n % 3),
    });
    if (n % 40 === 39) s.notice(NOTICES.compacted, false);
  }
  return s.items;
}
