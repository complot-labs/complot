/**
 * A computer that is not there, for the development page: the contract's own shapes, held in this
 * page, moving as a real one does when it is answered. Compiled out of a release build.
 */
import type { Agent, AgentConversation, AgentStatus, AttentionItem } from '../../shared/agents';
import type { ThreadWorkspace } from '../../shared/code';
import type { DeskTerminal } from '../../shared/desk';
import type { FileDiff, GitStatus, ShipPlan, ShipResult } from '../../shared/git';
import type { PullRequestSummary } from '../../shared/hosting';
import type { PocketLook } from '../../shared/pocket';
import type { Project } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import { RpcServer } from '../../shared/rpc/server';
import { createMemoryTransportPair, type Transport } from '../../shared/rpc/transport';
import type {
  Item,
  ItemOp,
  PersonRequest,
  ProviderStatus,
  RequestAnswer,
  SessionControl,
  Thread,
  ToolCall,
} from '../../shared/sessions';
import type { PendingMerge } from '../../shared/ship';
import type { TerminalInfo } from '../../shared/terminal';
import { StandScreen } from './screen';

/** `?checks`: a pull request is there and its checks still run; `?checks=no`: they cannot be waited for. */
const checks = new URLSearchParams(location.search).get('checks');

type Params = Record<string, unknown>;

const MIN = 60_000;
const start = Date.now();
const ago = (minutes: number): number => start - minutes * MIN;
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const NAMES = ['storefront', 'mobile-app', 'billing-api', 'data-pipeline', 'field-notes'] as const;
const folderOf = (name: string): string => `C:\\dev\\${name}`;

const projects: Project[] = NAMES.map((name, order) => ({
  id: name,
  name,
  path: folderOf(name),
  pinned: false,
  order,
  createdAt: ago(90_000),
  lastOpenedAt: ago(20),
  exists: true,
  git: {
    isRepository: true,
    root: folderOf(name),
    isSubfolder: false,
    defaultBranch: 'main',
    remotes: [],
    repo: { host: 'github', owner: 'studio', name },
    detectedAt: ago(20),
  },
  settings: {
    defaultWorkspace: 'worktree',
    baseBranch: null,
    setupScript: null,
    copyFiles: [],
    runScripts: null,
  },
  detectedScripts: [],
}));

const provider = (id: string, name: string): ProviderStatus => ({
  id,
  name,
  state: 'ready',
  reason: null,
  version: '1.0.0',
  path: null,
  account: null,
  capabilities: [
    'approvals',
    'questions',
    'interrupt',
    'steer',
    'images',
    'resume',
    'tools',
    'instructions',
  ],
  missing: {},
});
const providers = [
  provider('claude', 'Claude Code'),
  provider('codex', 'Codex'),
  provider('opencode', 'OpenCode'),
];

const option = (
  id: string,
  label: string,
  risk: 'none' | 'elevated' | 'unrestricted' = 'none',
) => ({
  id,
  label,
  hint: null,
  risk,
  group: null,
  unavailable: null,
});
const controlsOf = (id: string, values: Readonly<Record<string, string>>): SessionControl[] => {
  const models =
    id === 'claude'
      ? [option('opus', 'Opus 5.5'), option('sonnet', 'Sonnet 5.5')]
      : [option('gpt', 'gpt-5.3-codex'), option('mini', 'gpt-5.3-mini')];
  const first = models[0]?.id ?? '';
  return [
    {
      id: 'model',
      role: 'model',
      label: 'Model',
      options: models,
      value: values.model ?? first,
      defaultValue: first,
      applies: 'nextTurn',
    },
    {
      id: 'effort',
      role: 'effort',
      label: 'Effort',
      options: [
        option('low', 'Low'),
        option('medium', 'Medium'),
        option('high', 'High'),
        option('xhigh', 'Extra high'),
      ],
      value: values.effort ?? 'high',
      defaultValue: 'high',
      applies: 'nextTurn',
    },
    {
      id: 'access',
      role: 'access',
      label: 'Permission mode',
      options: [
        option('manual', 'Manual'),
        option('edits', 'Accept edits', 'elevated'),
        option('bypass', 'Bypass permissions', 'unrestricted'),
      ],
      value: values.access ?? 'manual',
      defaultValue: 'manual',
      applies: 'nextTurn',
    },
  ];
};

// ---------------------------------------------------------------------- conversations

let made = 0;
const newId = (what: string): string => `${what}-${++made}`;

const threads = new Map<string, Thread>();
const workspaces = new Map<string, ThreadWorkspace>();
const items = new Map<string, Item[]>();

function say(id: string, text: string, turnId: string, at: number): Item {
  return { id: newId('i'), seq: next(id), turnId, at, kind: 'text', text, streaming: false };
}
const next = (id: string): number => (items.get(id)?.at(-1)?.seq ?? 0) + 1;

function tool(
  id: string,
  turnId: string,
  at: number,
  name: string,
  category: ToolCall['category'],
  title: string,
  detail: ToolCall['detail'] = null,
  status: ToolCall['status'] = 'done',
): Item {
  return {
    id: newId('i'),
    seq: next(id),
    turnId,
    at,
    kind: 'tool',
    tool: {
      name,
      category,
      title,
      status,
      detail,
      startedAt: at,
      endedAt: status === 'running' ? null : at + 1200,
      parentItemId: null,
    },
  };
}

function put(id: string, ...added: Item[]): void {
  const list = items.get(id) ?? [];
  for (const item of added) list.push({ ...item, seq: (list.at(-1)?.seq ?? 0) + 1 });
  items.set(id, list);
}

const approval = (command: string, why: string): PersonRequest => ({
  id: newId('r'),
  type: 'approval',
  title: why,
  detail: {
    type: 'command',
    command,
    cwd: null,
    output: '',
    truncated: false,
    exitCode: null,
  },
  questions: [],
  choices: [
    { id: 'no', label: 'No', role: 'deny', dismisses: true },
    { id: 'yes', label: 'Yes', role: 'allow' },
  ],
  state: 'pending',
  answeredWith: null,
});

const question = (prompt: string, ...labels: string[]): PersonRequest => ({
  id: newId('r'),
  type: 'question',
  title: prompt,
  detail: null,
  questions: [
    {
      id: 'q',
      prompt,
      options: labels.map((label, index) => ({ id: String(index), label, hint: null })),
      multiple: false,
      allowText: true,
    },
  ],
  choices: [],
  state: 'pending',
  answeredWith: null,
});

interface Made {
  readonly id: string;
  readonly project: string | null;
  readonly agent?: string;
  readonly title: string;
  readonly tool: string;
  readonly state: Thread['state'];
  readonly unread?: boolean;
  readonly minutes: number;
  readonly files?: number;
}

function thread(m: Made): void {
  const at = ago(m.minutes);
  threads.set(m.id, {
    id: m.id,
    scope:
      m.agent !== undefined
        ? { kind: 'agent', agentId: m.agent }
        : m.project === null
          ? { kind: 'scratch' }
          : { kind: 'project', projectId: m.project },
    title: m.title,
    titleSource: 'generated',
    providerId: m.tool,
    controls: { effort: 'high' },
    cwd: folderOf(m.project ?? 'scratch'),
    state: m.state,
    pendingRequestId: null,
    unread: m.unread ?? false,
    preview: null,
    queued: [],
    context: null,
    createdAt: at - 40 * MIN,
    updatedAt: at,
    archivedAt: null,
  });
  if (m.agent !== undefined) return;
  workspaces.set(m.id, {
    threadId: m.id,
    projectId: m.project,
    kind: 'worktree',
    folder: `${folderOf('.worktrees')}\\${m.id}`,
    repository: true,
    branch: `work/${m.id}`,
    baseRef: 'origin/main',
    state: 'ready',
    step: null,
    failure: null,
    pending: null,
    pinned: false,
    // Where its pull request is there, all of it is committed.
    changes:
      checks === null
        ? { files: m.files ?? 0, added: (m.files ?? 0) * 3, removed: (m.files ?? 0) * 2 }
        : { files: 0, added: 0, removed: 0 },
    activeAt: at,
  });
}

function asks(id: string, request: PersonRequest): void {
  put(id, { id: newId('i'), seq: 0, turnId: 't', at: ago(2), kind: 'request', request });
  const one = threads.get(id);
  if (one !== undefined) {
    threads.set(id, { ...one, state: 'waiting', pendingRequestId: request.id });
  }
}

type Mine = Extract<Item, { kind: 'user' }>;
const me = (id: string, text: string, minutes: number, turnId = 't'): Mine => ({
  id: newId('i'),
  seq: next(id),
  turnId,
  at: ago(minutes),
  kind: 'user',
  text,
  attachments: [],
});
const ended = (id: string, minutes: number): Item => ({
  id: newId('i'),
  seq: next(id),
  turnId: 't',
  at: ago(minutes),
  kind: 'turnEnd',
  summary: {
    status: 'completed',
    durationMs: 92_000,
    model: 'opus',
    modelName: 'Opus 5.5',
    filesChanged: 2,
    added: 6,
    removed: 4,
    error: null,
  },
});

thread({
  id: 'cart',
  project: 'storefront',
  title: 'Cart totals are off by a cent',
  tool: 'claude',
  state: 'waiting',
  minutes: 2,
  files: 3,
});
for (let turn = 0; turn < 14; turn++) {
  const id = `old${turn}`;
  put(
    'cart',
    me(
      'cart',
      `And the ${['tax', 'shipping', 'discount'][turn % 3]} line, is it right?`,
      600 - turn * 20,
      id,
    ),
  );
  put(
    'cart',
    tool('cart', id, ago(599 - turn * 20), 'Read', 'read', 'src/checkout/tax.ts', {
      type: 'read',
      path: 'src/checkout/tax.ts',
    }),
  );
  put(
    'cart',
    say(
      'cart',
      'Yes: it is computed from the rounded sum, and the tests cover it with and without a discount.',
      id,
      ago(598 - turn * 20),
    ),
  );
}
put('cart', me('cart', 'Cart totals are off by a cent when a discount applies', 8));
for (const [name, path] of [
  ['Read', 'src/checkout/total.ts'],
  ['Read', 'src/checkout/Summary.tsx'],
  ['Edit', 'src/checkout/total.ts'],
  ['Edit', 'src/checkout/Summary.tsx'],
  ['Write', 'src/checkout/total.test.ts'],
] as const) {
  put(
    'cart',
    tool(
      'cart',
      't',
      ago(6),
      name,
      name === 'Read' ? 'read' : 'edit',
      path,
      name === 'Read'
        ? { type: 'read', path }
        : { type: 'edit', path, added: 3, removed: 2, patch: PATCH() },
    ),
  );
}
put(
  'cart',
  say(
    'cart',
    'Each line was rounded before the discount and the sum again after it: **that is where the cent went**. It is rounded once now, at the end.\n\n```ts\nreturn round(sum - off);\n```\n\nI want to run the checkout tests before you look at it.',
    't',
    ago(3),
  ),
);
asks('cart', approval('pnpm test checkout', 'Run the checkout tests'));

thread({
  id: 'invoice',
  project: 'billing-api',
  title: 'Write the invoice export',
  tool: 'codex',
  state: 'waiting',
  minutes: 6,
});
put('invoice', me('invoice', 'Write the invoice export as CSV', 9));
put('invoice', tool('invoice', 't', ago(8), 'Explore', 'search', 'src/invoices'));
put(
  'invoice',
  say(
    'invoice',
    'The columns can be the same as on the screen. Before I write it I need to know how to split it.',
    't',
    ago(7),
  ),
);
asks(
  'invoice',
  question('One CSV a month, or one for each customer?', 'One a month', 'One for each customer'),
);

thread({
  id: 'refunds',
  project: 'storefront',
  title: 'Write the missing refund tests',
  tool: 'codex',
  state: 'running',
  minutes: 1,
});
put('refunds', me('refunds', 'Write the missing tests for refunds', 4));
put('refunds', tool('refunds', 't', ago(3), 'Edit', 'edit', 'src/refunds/refund.test.ts'));
put(
  'refunds',
  say(
    'refunds',
    'Partial refunds and refunds after a price change had no test. I am writing those two.',
    't',
    ago(2),
  ),
);
put(
  'refunds',
  tool('refunds', 't', ago(1), 'Run', 'command', 'pnpm test refunds', null, 'running'),
);

thread({
  id: 'dark',
  project: 'mobile-app',
  title: 'Dark mode for the settings screen',
  tool: 'claude',
  state: 'idle',
  unread: true,
  minutes: 4,
  files: 2,
});
put('dark', me('dark', 'Dark mode for the settings screen, on both phones', 12));
put('dark', tool('dark', 't', ago(11), 'Read', 'read', 'app/settings.tsx'));
put('dark', tool('dark', 't', ago(10), 'Edit', 'edit', 'theme/colors.ts'));
put(
  'dark',
  say(
    'dark',
    'Done. Both phones follow the system now, and the switch on Android was fixed on the way.',
    't',
    ago(5),
  ),
);
put('dark', ended('dark', 4));

thread({
  id: 'nightly',
  project: 'data-pipeline',
  title: 'Why is the nightly run slower',
  tool: 'codex',
  state: 'idle',
  unread: true,
  minutes: 60,
});
put('nightly', me('nightly', 'Why is the nightly run 40 minutes slower since Monday?', 70));
put(
  'nightly',
  say(
    'nightly',
    'The join reads the whole orders table since the index was dropped in Monday’s migration.\n\n| Step | Before | Now |\n|---|---|---|\n| Join | 6 min | 47 min |\n| Load | 3 min | 3 min |',
    't',
    ago(61),
  ),
);
put('nightly', ended('nightly', 60));
thread({
  id: 'hero',
  project: 'storefront',
  title: 'Rewrite the hero',
  tool: 'opencode',
  state: 'idle',
  minutes: 2880,
});
put('hero', me('hero', 'Rewrite the hero, shorter', 2885));
put(
  'hero',
  say(
    'hero',
    'One line and one button now. The old text is in the commit before this one.',
    't',
    ago(2880),
  ),
);

const notice = (threadId: string, text: string): Item => ({
  kind: 'notice',
  id: newId('n'),
  turnId: null,
  seq: next(threadId),
  at: Date.now(),
  notice: { level: 'info', code: 'continuedOn', text, resetsAt: null },
});

// ---------------------------------------------------------------------- agents

const agent = (
  id: string,
  name: string,
  role: string,
  seed: string,
  color: Agent['color'],
  order: number,
): Agent => ({
  id,
  name,
  role,
  color,
  faceSeed: seed,
  instructions: '',
  providerId: 'claude',
  controls: {},
  browserMode: 'guided',
  spending: 'ask',
  tools: {
    browser: true,
    memory: true,
    routines: true,
    agents: true,
    apps: true,
  } as Agent['tools'],
  workspace: 'C:\\agents',
  folders: [],
  mainThreadId: `a-${id}`,
  createdBy: null,
  paused: false,
  pinned: false,
  order,
  createdAt: ago(9000),
  updatedAt: ago(10),
  primary: id === 'vera',
});
const agents = [
  agent('vera', 'Vera', 'Chief of staff', 'star', 'amber', 0),
  agent('nora', 'Nora', 'Mail', 'drop', 'violet', 1),
  agent('otto', 'Otto', 'Research', 'kite', 'blue', 2),
];
const statusOf = (id: string, change: Partial<AgentStatus>): AgentStatus => ({
  agentId: id,
  state: 'idle',
  activity: null,
  activityKind: null,
  waitingFor: null,
  threadId: `a-${id}`,
  questionId: null,
  tabId: null,
  failed: false,
  error: null,
  resetsAt: null,
  browserInUse: false,
  running: 0,
  abilities: [],
  ...change,
});
const statuses = new Map<string, AgentStatus>([
  ['vera', statusOf('vera', { state: 'working', activityKind: 'thinking' })],
  ['nora', statusOf('nora', { state: 'waiting', waitingFor: 'review' })],
  [
    'otto',
    statusOf('otto', {
      state: 'working',
      activityKind: 'browser',
      activity: 'terra-studio.example',
    }),
  ],
]);
thread({
  id: 'a-vera',
  project: null,
  agent: 'vera',
  title: '',
  tool: 'claude',
  state: 'running',
  minutes: 1,
});
put(
  'a-vera',
  me('a-vera', 'I want three suppliers for the clay mugs, with prices, by tonight', 14),
);
put(
  'a-vera',
  say(
    'a-vera',
    'Otto is looking for them and Nora will ask the two that do not show a price. You get one table when it is done.',
    't',
    ago(13),
  ),
);
thread({
  id: 'a-nora',
  project: null,
  agent: 'nora',
  title: '',
  tool: 'claude',
  state: 'waiting',
  minutes: 3,
});
put(
  'a-nora',
  say(
    'a-nora',
    'Terra Studio does not show prices for more than 50. I wrote this for them:',
    't',
    ago(4),
  ),
);
asks('a-nora', {
  id: 'letter',
  type: 'approval',
  title: 'Send this mail?',
  detail: {
    type: 'fields',
    fields: [
      { label: 'To', value: 'Terra Studio' },
      {
        label: 'Text',
        value:
          'Hi! We would like 200 clay mugs for February. Could you send us the price for that amount, and the time it takes?',
      },
    ],
    hidden: 0,
  },
  questions: [],
  choices: [
    { id: 'no', label: 'Not now', role: 'deny', dismisses: true },
    { id: 'yes', label: 'Send', role: 'allow' },
  ],
  state: 'pending',
  answeredWith: null,
});
thread({
  id: 'a-otto',
  project: null,
  agent: 'otto',
  title: '',
  tool: 'claude',
  state: 'running',
  minutes: 1,
});
put(
  'a-otto',
  say(
    'a-otto',
    'Two suppliers so far, both in stock. I am looking for a third that ships in under two weeks.',
    't',
    ago(2),
  ),
);

const attention = (): AttentionItem[] =>
  threads.get('a-nora')?.state !== 'waiting'
    ? []
    : [
        {
          key: 'approval:letter',
          kind: 'approval',
          agentId: 'nora',
          threadId: 'a-nora',
          itemId: items.get('a-nora')?.at(-1)?.id ?? null,
          subjectId: 'letter',
          since: ago(3),
          text: 'Send this mail?',
        },
      ];

// ---------------------------------------------------------------------- terminals

const ESC = String.fromCharCode(27);
const COLS = 92;
const ROWS = 30;
const dim = (text: string): string => `${ESC}[2m${text}${ESC}[22m`;
const bold = (text: string): string => `${ESC}[1m${text}${ESC}[22m`;
const blue = (text: string): string => `${ESC}[34m${text}${ESC}[39m`;

let mark = 1;
const CHOICES = [
  'Yes',
  'Yes, and don’t ask again for npx linkinator commands',
  'No, and tell Claude what to do differently',
];
const head = [
  ` ${bold('Claude Code')}  ${dim('Opus 5.5')}`,
  ` ${dim('C:\\dev\\field-notes')}`,
  '',
  '› Turn the October notes into a one page summary',
  '',
  `${ESC}[32m●${ESC}[39m ${bold('Read')}(notes/2026-10)`,
  '  ⎿  Read 23 files',
  '',
  '● I have the summary. I want to check the links before I write it.',
  '',
];
const asking = (): string[] => [
  blue('─'.repeat(COLS)),
  ` ${blue(bold('Bash command'))}`,
  '',
  '   npx linkinator notes/2026-10',
  `   ${dim('Check the links of the notes')}`,
  '',
  ' Do you want to proceed?',
  ...CHOICES.map((label, index) =>
    index + 1 === mark
      ? ` ${blue('❯')} ${blue(`${index + 1}. ${label}`)}`
      : `   ${index + 1}. ${label}`,
  ),
  '',
  ` ${dim('Esc to cancel')}`,
];
let body: string[] = [];
const paint = (): string => `${ESC}[2J${ESC}[3J${ESC}[H${[...head, ...body].join('\r\n')}`;
body = asking();

const desk = new Map<string, DeskTerminal>();
const terminal = (
  id: string,
  projectId: string,
  toolId: DeskTerminal['tool'],
  title: string,
  state: DeskTerminal['state'],
  minutes: number,
): void => {
  desk.set(id, {
    id,
    projectId,
    tool: toolId,
    title,
    state,
    terminalId: state === 'asleep' ? null : `s-${id}`,
    cwd: folderOf(projectId),
    branch: null,
    serves: null,
    resumes: true,
    chats: false,
    unread: false,
    createdAt: ago(500),
    activeAt: ago(minutes),
  });
};
terminal('notes', 'field-notes', 'claude', 'Turn the October notes into a summary', 'needs', 20);
terminal('hooks', 'billing-api', 'cursor', 'Retry failed webhooks', 'asleep', 8);
terminal('dev', 'storefront', null, 'pnpm dev', 'working', 60);

const screens = new Map<string, { text: string; seq: number }>([
  ['s-notes', { text: paint(), seq: 1000 }],
  [
    's-dev',
    {
      text: `${Array.from({ length: 140 }, (_, line) => dim(`10:${String(line % 60).padStart(2, '0')} [vite] page reload src/cart/Line${line}.tsx`)).join('\r\n')}\r\n\r\n  ${bold('VITE')} ready in 412 ms\r\n\r\n  ➜  Local: ${ESC}[36mhttp://localhost:5173/${ESC}[39m\r\n`,
      seq: 1000,
    },
  ],
]);

const infoOf = (id: string): TerminalInfo => ({
  id,
  title: '',
  shellId: 'powershell',
  kind: 'shell',
  task: null,
  owner: null,
  cwd: 'C:\\dev',
  currentCwd: null,
  pid: 1,
  cols: COLS,
  rows: ROWS,
  status: 'running',
  exitCode: null,
  integration: true,
  command: null,
  lastCommand: null,
  urls: [],
  createdAt: ago(500),
});

// ---------------------------------------------------------------------- changes

function PATCH(): string {
  return '@@ -1,4 +1,4 @@ export function total\n export function total(lines, off) {\n-  let sum = 0;\n-  return round(sum - round(off));\n+  const sum = lines.reduce((all, l) => all + l.price * l.qty, 0);\n+  return round(sum - off);\n }';
}
const lineOf = (text: string): FileDiff['hunks'][number]['lines'][number] => ({
  kind: text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : 'context',
  oldLine: null,
  newLine: null,
  text: text.slice(1),
  noNewline: false,
});
const DIFFS: Readonly<Record<string, readonly string[]>> = {
  'src/checkout/total.ts': [
    ' export function total(lines, off) {',
    '-  let sum = 0;',
    '-  for (const { price, qty } of lines) {',
    '-    sum += round(price * qty);',
    '-  }',
    '-  return round(sum - round(off));',
    '+  const sum = lines.reduce((all, line) => all + line.price * line.qty, 0);',
    '+  return round(sum - off);',
    ' }',
  ],
  'src/checkout/total.test.ts': [
    "+test('rounds once, at the end', () => {",
    '+  const cart = [{ price: 19.99, qty: 3 }];',
    '+  expect(total(cart, 8.995)).toBe(50.98);',
    '+});',
  ],
  'src/checkout/Summary.tsx': [
    '-  <b>{money(round(sum))}</b>',
    '+  <b>{money(total(lines, off))}</b>',
  ],
};
const count = (path: string, sign: string): number =>
  (DIFFS[path] ?? []).filter((line) => line.startsWith(sign)).length;
const shipped = { stage: (checks === null ? 'open' : 'merge') as 'open' | 'merge' | 'merged' };
let later: PendingMerge | null = null;
const pullOf = (state: 'open' | 'merged'): PullRequestSummary => ({
  repo: { host: 'github', owner: 'studio', name: 'storefront' },
  number: 48,
  title: 'Round cart totals once',
  url: 'https://github.com/studio/storefront/pull/48',
  state,
  draft: false,
  headBranch: 'work/cart',
  headSha: 'a1',
  baseBranch: 'main',
  author: 'ada',
  createdAt: ago(1),
  updatedAt: ago(1),
  mergedAt: null,
  mergeable: true,
  mergeableState: checks === null ? 'clean' : 'blocked',
  reviewDecision: null,
  checks:
    checks === null
      ? { state: 'passed', total: 3, passed: 3, failed: 0, pending: 0 }
      : { state: 'pending', total: 3, passed: 1, failed: 0, pending: 2 },
});
const statusNow = (folder: string): GitStatus => {
  const loose = shipped.stage === 'open';
  const files = Object.keys(DIFFS);
  return {
    folder,
    root: folder,
    branch: 'work/cart',
    head: 'a1',
    detached: false,
    unborn: false,
    upstream: loose ? null : 'origin/work/cart',
    upstreamGone: false,
    ahead: 0,
    behind: 0,
    files: loose
      ? files.map((path) => ({ path, oldPath: null, staged: null, unstaged: 'modified' }) as never)
      : [],
    truncated: false,
    totals: loose ? { files: 3, added: 7, removed: 6 } : { files: 0, added: 0, removed: 0 },
    conflicts: 0,
    operation: null,
    stashes: 0,
    updatedAt: Date.now(),
  };
};
const planNow = (folder: string): ShipPlan => ({
  folder,
  action:
    shipped.stage === 'open'
      ? 'commitPushOpen'
      : shipped.stage === 'merge' && checks === null
        ? 'merge'
        : 'nothing',
  reason:
    shipped.stage === 'open'
      ? 'changes'
      : shipped.stage === 'merge'
        ? checks === null
          ? 'readyToMerge'
          : 'checksPending'
        : 'merged',
  newBranch: false,
  needsConnection: false,
  facts: {
    root: folder,
    branch: 'work/cart',
    head: 'a1',
    defaultBranch: 'main',
    onDefault: false,
    upstream: null,
    upstreamGone: false,
    ahead: 0,
    behind: 0,
    remote: 'origin',
    changes: statusNow(folder).totals,
    conflicts: 0,
    operation: null,
    baseRef: 'origin/main',
    aheadOfBase: 1,
    unpublished: 0,
    repo: { host: 'github', owner: 'studio', name: 'storefront' },
    connected: true,
    pullRequest:
      shipped.stage === 'open' ? null : pullOf(shipped.stage === 'merged' ? 'merged' : 'open'),
    pullRequestKnown: true,
  } as ShipPlan['facts'],
  madeAt: Date.now(),
});

// ---------------------------------------------------------------------- its answers

const LOOK: PocketLook = {
  language: new URLSearchParams(location.search).get('lang') === 'es' ? 'es' : 'en',
  accent: (new URLSearchParams(location.search).get('accent') ?? 'green') as PocketLook['accent'],
  accentColor: '#4c8dff',
  contrast: 0,
  diffPalette: 'standard',
  showReasoning: true,
  mergeMethod: 'squash',
  deleteBranchOnMerge: true,
  defaultBranch: {},
};

export class World {
  readonly #server: RpcServer;

  constructor() {
    this.#server = new RpcServer({
      resolve: (method) => {
        const answer = (this.#answers as Record<string, ((params: Params) => unknown) | undefined>)[
          method
        ];
        if (answer === undefined) {
          return () => {
            throw new RpcError('pocket.closed', `${method} is not for a phone`);
          };
        }
        return async (params) => {
          await wait(40);
          return structuredClone(await answer((params ?? {}) as Params));
        };
      },
      onInternalError: (error, method) => console.error(method, error),
    });
  }

  connect(): Transport {
    const [page, computer] = createMemoryTransportPair();
    this.#server.accept(computer, { id: 'page', kind: 'test' });
    return page;
  }

  /** The words of a development address: a room of its own, no agents, nothing at all. */
  empty(): void {
    threads.clear();
    workspaces.clear();
    desk.clear();
    agents.splice(0);
    projects.splice(0);
  }

  #tell(topic: string, payload: unknown): void {
    this.#server.publish(topic, structuredClone(payload));
  }

  #thread(id: string, change: Partial<Thread>): void {
    const one = threads.get(id);
    if (one === undefined) return;
    const now = { ...one, ...change, updatedAt: Date.now() };
    threads.set(id, now);
    this.#tell('sessions.threadChanged', now);
  }

  #ops(threadId: string, ops: ItemOp[]): void {
    this.#tell('sessions.itemsChanged', { threadId, ops });
  }

  #add(threadId: string, item: Item): Item {
    put(threadId, item);
    const added = items.get(threadId)?.at(-1) as Item;
    this.#ops(threadId, [{ op: 'add', item: added }]);
    return added;
  }

  #replace(threadId: string, item: Item): void {
    const list = items.get(threadId) ?? [];
    items.set(
      threadId,
      list.map((one) => (one.id === item.id ? item : one)),
    );
    this.#ops(threadId, [{ op: 'replace', item }]);
  }

  /** A turn as one goes: a step, then its words as they are written. */
  async #turn(id: string, command: string, words: string): Promise<void> {
    const turnId = threads.get(id)?.pendingRequestId === null ? newId('t') : 't';
    this.#thread(id, { state: 'running', pendingRequestId: null });
    await wait(500);
    const step = this.#add(
      id,
      tool(id, turnId, Date.now(), 'Bash', 'command', command, null, 'running'),
    );
    await wait(1900);
    if (threads.get(id)?.state !== 'running' || step.kind !== 'tool') return;
    this.#replace(id, { ...step, tool: { ...step.tool, status: 'done', endedAt: Date.now() } });
    const text = this.#add(id, {
      id: newId('i'),
      seq: 0,
      turnId,
      at: Date.now(),
      kind: 'text',
      text: '',
      streaming: true,
    });
    if (text.kind !== 'text') return;
    let written = '';
    for (const word of words.split(/(?<= )/)) {
      await wait(45);
      if (threads.get(id)?.state !== 'running') break;
      written += word;
      this.#ops(id, [{ op: 'append', id: text.id, text: word }]);
    }
    this.#replace(id, { ...text, text: written, streaming: false });
    this.#add(id, { ...ended(id, 0), turnId, at: Date.now() });
    this.#thread(id, { state: 'idle', unread: true });
  }

  #settle(id: string, requestId: string, answer: RequestAnswer): void {
    const item = (items.get(id) ?? []).find(
      (one) => one.kind === 'request' && one.request.id === requestId,
    );
    if (item?.kind !== 'request') return;
    const picked = Object.values(answer.picks)[0]?.[0] ?? null;
    this.#replace(id, {
      ...item,
      request: { ...item.request, state: 'answered', answeredWith: answer.choiceId ?? picked },
    });
    if (answer.choiceId === 'no') {
      this.#thread(id, { state: 'idle', pendingRequestId: null });
      this.#add(id, {
        ...say(id, 'All right, I will not. What should I do instead?', 't', 0),
        at: Date.now(),
      });
    } else {
      void this.#turn(
        id,
        'pnpm test checkout',
        'All 18 pass. The totals are right with and without a discount.',
      );
    }
    this.#tell('agents.attentionChanged', { items: attention(), counts: {} });
    if (id === 'a-nora') {
      const now = statusOf('nora', { state: 'idle' });
      statuses.set('nora', now);
      this.#tell('agents.statusChanged', now);
    }
  }

  /** The browser of whichever agent the page looks at. */
  readonly screen = new StandScreen((topic, payload) => this.#tell(topic, payload));

  readonly #answers = {
    ...this.screen.answers,
    'pocket.look': () => LOOK,
    'pocket.watch': () => undefined,
    'pocket.file': () => undefined,
    'projects.list': () => projects,
    'sessions.threads': () => [...threads.values()],
    'sessions.thread': ({ id }: Params) => threads.get(id as string) ?? null,
    'sessions.items': ({ threadId, beforeSeq, limit }: Params) => {
      const all = items.get(threadId as string) ?? [];
      const before =
        beforeSeq === null ? all : all.filter((item) => item.seq < (beforeSeq as number));
      const page = before.slice(-(limit as number));
      return { items: page, hasMore: page.length < before.length };
    },
    'sessions.providers': () => providers,
    'sessions.controls': ({ providerId, values }: Params) =>
      controlsOf(providerId as string, values as Record<string, string>),
    'sessions.defaults': () => ({}),
    'sessions.limits': () => [
      {
        providerId: 'claude',
        account: null,
        state: 'ok',
        windows: [{ id: 'five', label: '5-hour', usedPercent: 40, resetsAt: null }],
        updatedAt: start,
        unavailable: null,
      },
    ],
    'sessions.send': ({ threadId, text, attachments, drawn }: Params) => {
      const id = threadId as string;
      const one = threads.get(id);
      const ids = drawn as { itemId: string; turnId: string } | undefined;
      if (one?.state === 'running' || one?.state === 'waiting') {
        const queued = { id: newId('q'), text: text as string, attachments: attachments as never };
        this.#thread(id, { queued: [...one.queued, queued] });
        return { turnId: null, queuedId: queued.id };
      }
      this.#add(id, {
        ...me(id, text as string, 0),
        id: ids?.itemId ?? newId('i'),
        attachments: attachments as never,
        at: Date.now(),
      });
      void this.#turn(
        id,
        'pnpm test',
        'Done. There is a test for two discounts at once now, and it passes.',
      );
      return { turnId: ids?.turnId ?? 't', queuedId: null };
    },
    'sessions.editQueued': ({ threadId, queuedId }: Params) => {
      const one = threads.get(threadId as string);
      this.#thread(threadId as string, {
        queued: (one?.queued ?? []).filter((queued) => queued.id !== queuedId),
      });
    },
    'sessions.answer': ({ threadId, requestId, answer }: Params) =>
      this.#settle(threadId as string, requestId as string, answer as RequestAnswer),
    'sessions.interrupt': ({ threadId }: Params) => {
      this.#thread(threadId as string, { state: 'idle' });
    },
    'sessions.updateThread': ({ id, controls, unread }: Params) => {
      this.#thread(id as string, {
        ...(controls === null ? {} : { controls: controls as Record<string, string> }),
        ...(unread === null ? {} : { unread: unread as boolean }),
      });
      return threads.get(id as string);
    },
    'code.workspaces': () => [...workspaces.values()],
    'code.turns': () => [],
    'code.recountChanges': () => undefined,
    'code.startThread': async ({ projectId, providerId, firstMessage }: Params) => {
      const id = newId('new');
      const title = (firstMessage as string).slice(0, 60);
      thread({
        id,
        project: projectId as string,
        title,
        tool: providerId as string,
        state: 'idle',
        minutes: 0,
      });
      const workspace = {
        ...(workspaces.get(id) as ThreadWorkspace),
        state: 'preparing' as const,
        folder: null,
        step: 'worktree' as const,
        pending: { text: firstMessage as string, attachments: [] },
      };
      workspaces.set(id, workspace);
      void wait(1800).then(() => {
        const ready = {
          ...workspace,
          state: 'ready' as const,
          step: null,
          pending: null,
          folder: folderOf(id),
        };
        workspaces.set(id, ready);
        this.#add(id, { ...me(id, firstMessage as string, 0), at: Date.now() });
        this.#tell('code.workspaceChanged', ready);
        void this.#turn(
          id,
          'rg checkout',
          'I read the part you mean. It is a small change in one place. Shall I make it?',
        );
      });
      return { thread: threads.get(id), workspace };
    },
    'hosting.links': () => [],
    'hosting.pullRequest': () => ({
      ...pullOf('open'),
      allowedMergeMethods: ['merge', 'rebase'],
      blockedReason: 'checksPending',
    }),
    'ship.pendingMerge': () => later,
    'ship.mergeWhenPassed': ({ threadId, repo, number, method, expectedHead }: Params) => {
      if (checks === 'no') throw new Error('Its checks did not start');
      later = { threadId, repo, number, method, headSha: expectedHead, at: Date.now() } as never;
      this.#tell('ship.pendingMergeChanged', { threadId: threadId as string, merge: later });
      return later;
    },
    'ship.dropPendingMerge': ({ threadId }: Params) => {
      later = null;
      this.#tell('ship.pendingMergeChanged', { threadId: threadId as string, merge: null });
    },
    'agents.list': () => agents,
    'agents.update': ({ id, patch }: Params) => {
      const at = agents.findIndex((one) => one.id === id);
      const now = agents[at] as Agent;
      const { providerId, controls } = patch as {
        readonly providerId: string | null;
        readonly controls: Readonly<Record<string, string>>;
      };
      const next: Agent = {
        ...now,
        providerId: providerId ?? now.providerId,
        controls: providerId === null ? { ...now.controls, ...controls } : controls,
        updatedAt: Date.now(),
      };
      agents[at] = next;
      this.#tell('agents.changed', next);
      const model = controlsOf(next.providerId, next.controls)[0];
      if ('model' in controls) {
        const tool = providers.find((one) => one.id === next.providerId)?.name;
        const name = model?.options.find((one) => one.id === model.value)?.label;
        this.#add(`a-${id}`, notice(`a-${id}`, `Now on ${tool} · ${name}`));
      }
      return next;
    },
    'agents.statuses': () => agents.map(({ id }) => statuses.get(id)),
    'agents.questions': () => [],
    'agents.drafts': () => [],
    'updates.state': () =>
      location.search.includes('update') ? { kind: 'ready', version: '0.3.0' } : { kind: 'none' },
    'updates.install': () => {
      this.#tell('updates.changed', { kind: 'restarting', version: '0.3.0' });
    },
    'agents.attention': () => ({ items: agents.length === 0 ? [] : attention(), counts: {} }),
    'agents.conversations': ({ agentId }: Params): AgentConversation[] => [
      { thread: threads.get(`a-${agentId}`) as Thread, main: true, routineId: null, roomId: null },
    ],
    'agents.send': ({ agentId, text }: Params) => {
      const id = `a-${agentId}`;
      this.#add(id, { ...me(id, text as string, 0), at: Date.now() });
      void this.#turn(id, 'notes.md', 'On it. I will write here when I have something to show.');
      return { threadId: id, turnId: 't', queuedId: null };
    },
    'desk.tools': () => [
      { id: 'claude', name: 'Claude Code', installed: true, install: null },
      { id: 'cursor', name: 'Cursor', installed: true, install: null },
    ],
    'desk.list': () => [...desk.values()],
    'desk.seen': () => undefined,
    'desk.wake': async ({ id }: Params) => {
      await wait(900);
      const one = {
        ...(desk.get(id as string) as DeskTerminal),
        state: 'idle' as const,
        terminalId: 's-dev',
      };
      desk.set(one.id, one);
      this.#tell('desk.changed', one);
      return one;
    },
    'terminal.attach': ({ id }: Params) => {
      const screen = screens.get(id as string);
      return { info: infoOf(id as string), snapshot: screen?.text ?? '', seq: screen?.seq ?? 0 };
    },
    'terminal.detach': () => undefined,
    'terminal.ack': () => undefined,
    'terminal.write': ({ id, data }: Params) => {
      const screen = screens.get(id as string);
      if (screen === undefined) return;
      let out = data as string;
      if (id === 's-notes') {
        if (data === `${ESC}[A`) mark = Math.max(1, mark - 1);
        else if (data === `${ESC}[B`) mark = Math.min(CHOICES.length, mark + 1);
        else if (data === '\r' && body.length > 5) {
          body = [
            mark === 3 ? '  ⎿  Not run' : '  ⎿  23 files, 118 links, all reachable',
            '',
            '› ',
          ];
          const one = { ...(desk.get('notes') as DeskTerminal), state: 'idle' as const };
          desk.set('notes', one);
          this.#tell('desk.changed', one);
        } else body = [...body, data as string];
        if (body.length > 5) body = asking();
        out = paint();
      } else if (data === '\r') out = '\r\nPS C:\\dev> ';
      screen.seq += out.length;
      this.#tell('terminal.output', { id, data: out, seq: screen.seq });
    },
    'git.status': ({ folder }: Params) => statusNow(folder as string),
    'git.watch': () => undefined,
    'git.nextStep': ({ folder }: Params) => planNow(folder as string),
    'git.diff': ({ scope }: Params) => ({
      root: '',
      scope,
      from: null,
      to: null,
      files: Object.keys(DIFFS).map((path) => ({
        path,
        oldPath: null,
        status: 'modified',
        added: count(path, '+'),
        removed: count(path, '-'),
        binary: false,
      })),
      totals: { files: 3, added: 7, removed: 6 },
    }),
    'git.fileDiff': ({ path }: Params) => ({
      path,
      oldPath: null,
      status: 'modified',
      binary: false,
      tooLarge: false,
      bytes: 100,
      added: 1,
      removed: 1,
      hunks: [
        {
          header: '@@',
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 1,
          section: null,
          lines: (DIFFS[path as string] ?? []).map(lineOf),
        },
      ],
    }),
    'git.ship': async ({ folder, plan, options }: Params): Promise<ShipResult> => {
      const { operationId } = options as { operationId: string };
      const { action } = plan as ShipPlan;
      const phases =
        action === 'merge'
          ? (['merging'] as const)
          : (['naming', 'committing', 'pushing', 'opening'] as const);
      for (const phase of phases) {
        this.#tell('git.shipProgress', {
          operationId,
          folder,
          phase,
          state: 'started',
          detail: null,
        });
        await wait(600);
      }
      shipped.stage = action === 'merge' ? 'merged' : 'merge';
      return {
        operationId,
        action,
        ok: true,
        steps: phases.map((phase) => ({ phase, state: 'done' }) as ShipResult['steps'][number]),
        branch: 'work/cart',
        commit: null,
        pushed: true,
        pullRequest: pullOf(action === 'merge' ? 'merged' : 'open'),
        error: null,
        next: planNow(folder as string),
      };
    },
  };
}
