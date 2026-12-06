import type {
  Capability,
  ControlOption,
  ProviderId,
  ProviderStatus,
  SessionControl,
} from '../../../shared/sessions';
import { presentControls } from '../../../shared/wording';
import type {
  AttachSource,
  BranchOption,
  ComposerCommand,
  ComposerDraft,
  FileHit,
  FileSearch,
  ProjectOption,
} from '../../features/composer';

/**
 * Fixtures for the composer's review page. They copy the shape of what the
 * drivers report: every noun and value below is written the way the tool
 * writes it, which is the point of the page.
 */

const opt = (
  id: string,
  extra: Partial<ControlOption> & { readonly label?: string } = {},
): ControlOption => ({
  id,
  label: extra.label ?? id,
  hint: null,
  risk: 'none',
  group: null,
  unavailable: null,
  ...extra,
});

const control = (
  id: string,
  role: SessionControl['role'],
  label: string,
  options: readonly ControlOption[],
  value: string,
  applies: SessionControl['applies'],
): SessionControl => ({ id, role, label, options, value, defaultValue: value, applies });

const provider = (
  id: string,
  name: string,
  capabilities: readonly Capability[],
  extra: Partial<ProviderStatus> = {},
): ProviderStatus => ({
  id: id as ProviderId,
  name,
  state: 'ready',
  reason: null,
  version: '1.0.0',
  path: null,
  account: null,
  capabilities,
  missing: {},
  ...extra,
});

export type ToolId = 'claude' | 'codex' | 'opencode' | 'grok' | 'antigravity' | 'cursor';

/** One access control, an effort control, every capability. */
const claude = provider('claude', 'Claude Code', [
  'approvals',
  'questions',
  'interrupt',
  'steer',
  'images',
  'resume',
]);

/** Two access controls; changes apply from the next turn; it cannot be steered. */
const codex = provider('codex', 'Codex', ['approvals', 'interrupt', 'images', 'resume'], {
  missing: { steer: 'Codex takes the next message when the turn ends.' },
});

/** A variant in place of effort, a long grouped model list, one more control of its own. */
const opencode = provider('opencode', 'OpenCode', ['approvals', 'interrupt', 'images']);

/** No effort levels, no pictures, and it cannot ask before it acts. */
const grok = provider('grok', 'Grok', ['interrupt'], {
  missing: {
    approvals: 'Its headless mode has no approval step.',
    images: 'This version reads text only.',
  },
});

const antigravity = provider('antigravity', 'Antigravity', [], {
  state: 'signedOut',
  reason: 'Antigravity is signed out. Sign in to use it.',
  version: '2.4.0',
});

/** A mode of its own beside the access control; it takes no instructions per session. */
const cursor = provider('cursor', 'Cursor', ['approvals', 'interrupt', 'images', 'resume'], {
  missing: {
    instructions: 'Cursor reads instructions only from its own rule files, not per session',
  },
});

export const PROVIDERS: readonly ProviderStatus[] = [
  claude,
  codex,
  opencode,
  grok,
  antigravity,
  cursor,
];

export const providerOf = (id: ToolId): ProviderStatus =>
  PROVIDERS.find((entry) => entry.id === id) as ProviderStatus;

export const notInstalled = (id: ToolId): ProviderStatus => ({
  ...providerOf(id),
  state: 'notInstalled',
  reason: null,
  version: null,
  capabilities: [],
});

const CLAUDE_MODES: readonly ControlOption[] = [
  opt('default'),
  opt('acceptEdits', { risk: 'elevated' }),
  opt('plan'),
  opt('auto', { risk: 'elevated' }),
  opt('dontAsk'),
  opt('bypassPermissions', { risk: 'unrestricted' }),
];

const OPENCODE_MODELS: readonly ControlOption[] = [
  ...['Atlas Large', 'Atlas Medium', 'Atlas Small', 'Quill 3 Pro', 'Quill 3', 'Quill 3 Flash'].map(
    (label) => opt(label.toLowerCase().replaceAll(' ', '-'), { label, group: 'Hosted' }),
  ),
  ...['Harbor 34B', 'Harbor 14B', 'Pebble 8B Instruct'].map((label) =>
    opt(label.toLowerCase().replaceAll(' ', '-'), { label, group: 'Local' }),
  ),
  ...['Tern Code Fast', 'Tern Code', 'Tern Reason'].map((label) =>
    opt(label.toLowerCase().replaceAll(' ', '-'), {
      label,
      group: 'Zen',
      ...(label === 'Tern Reason' ? { unavailable: 'Your plan does not include this model' } : {}),
    }),
  ),
];

/** What each driver reports for a new thread, ids and all, careful values first. */
const REPORTED: Readonly<Record<ToolId, readonly SessionControl[]>> = {
  claude: [
    control(
      'model',
      'model',
      'Model',
      [
        opt('claude-fable-5-2', { label: 'Fable 5.2' }),
        opt('claude-opus-4-8', { label: 'Opus 4.8' }),
        opt('claude-sonnet-4-8', { label: 'Sonnet 4.8' }),
        opt('claude-haiku-4-5', { label: 'Haiku 4.5' }),
      ],
      'claude-fable-5-2',
      'now',
    ),
    control(
      'effort',
      'effort',
      'Effort',
      ['low', 'medium', 'high', 'xhigh', 'max'].map((id) => opt(id)),
      'high',
      'now',
    ),
    control('permissionMode', 'access', 'Permission mode', CLAUDE_MODES, 'default', 'now'),
  ],
  codex: [
    control(
      'model',
      'model',
      'Model',
      [
        opt('gpt-5.3-codex'),
        opt('gpt-5.3-codex-mini'),
        opt('gpt-5.2', { hint: 'A general model, for work that is not only code' }),
      ],
      'gpt-5.3-codex',
      'nextTurn',
    ),
    control(
      'effort',
      'effort',
      'Reasoning effort',
      ['low', 'medium', 'high', 'xhigh'].map((id) => opt(id)),
      'medium',
      'nextTurn',
    ),
    control(
      'approvalPolicy',
      'access',
      'Approval policy',
      [
        opt('untrusted'),
        opt('on-request', { risk: 'elevated' }),
        opt('never', { risk: 'unrestricted' }),
      ],
      'untrusted',
      'nextTurn',
    ),
    control(
      'sandbox',
      'access',
      'Sandbox',
      [
        opt('read-only'),
        opt('workspace-write'),
        opt('danger-full-access', { risk: 'unrestricted' }),
      ],
      'workspace-write',
      'nextTurn',
    ),
  ],
  opencode: [
    control('model', 'model', 'Model', OPENCODE_MODELS, 'atlas-medium', 'nextTurn'),
    control(
      'variant',
      'effort',
      'Variant',
      ['minimal', 'low', 'high', 'max'].map((id) => opt(id)),
      'high',
      'nextTurn',
    ),
    // As its driver lists it: the same id, values and words.
    control(
      'permissionMode',
      'access',
      'Permissions',
      [
        opt('ask', { label: 'Ask first' }),
        opt('config', { label: 'As configured', risk: 'elevated' }),
      ],
      'ask',
      'nextTurn',
    ),
    control('agent', 'other', 'Agent', [opt('build'), opt('plan')], 'build', 'nextTurn'),
  ],
  grok: [
    control(
      'model',
      'model',
      'Model',
      [opt('grok-code-fast-1'), opt('grok-4-heavy')],
      'grok-code-fast-1',
      'newSession',
    ),
  ],
  antigravity: [],
  // As its driver lists them: the models by the names the tool gives, its modes, and the
  // app's two words for what its `--force` flag does.
  cursor: [
    control(
      'model',
      'model',
      'Model',
      [
        opt('auto', { label: 'Auto' }),
        opt('composer-2', { label: 'Composer 2' }),
        opt('composer-2-fast', { label: 'Composer 2 Fast' }),
      ],
      'auto',
      'nextTurn',
    ),
    control(
      'mode',
      'other',
      'Mode',
      [
        opt('agent', { label: 'Agent' }),
        opt('plan', { label: 'Plan' }),
        opt('ask', { label: 'Ask' }),
      ],
      'agent',
      'now',
    ),
    control(
      'permissionMode',
      'access',
      'Permissions',
      [
        opt('ask', { label: 'Ask first' }),
        opt('force', { label: 'Run everything', risk: 'unrestricted' }),
      ],
      'ask',
      'nextTurn',
    ),
  ],
};

/**
 * The controls as they reach the interface: the host writes every list a
 * driver reports for reading (shared/wording), and so does this page.
 */
export const CONTROLS: Readonly<Record<ToolId, readonly SessionControl[]>> = {
  claude: presentControls('claude', REPORTED.claude),
  codex: presentControls('codex', REPORTED.codex),
  opencode: presentControls('opencode', REPORTED.opencode),
  grok: presentControls('grok', REPORTED.grok),
  antigravity: presentControls('antigravity', REPORTED.antigravity),
  cursor: presentControls('cursor', REPORTED.cursor),
};

/** The same controls with some values changed. */
export function withValues(
  controls: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
): readonly SessionControl[] {
  return controls.map((entry) => {
    const value = values[entry.id];
    return value === undefined ? entry : { ...entry, value };
  });
}

/** The same controls with one option marked as not available, with the tool's reason. */
export function withUnavailable(
  controls: readonly SessionControl[],
  controlId: string,
  optionId: string,
  reason: string,
): readonly SessionControl[] {
  return controls.map((entry) =>
    entry.id !== controlId
      ? entry
      : {
          ...entry,
          options: entry.options.map((option) =>
            option.id === optionId ? { ...option, unavailable: reason } : option,
          ),
        },
  );
}

// ------------------------------------------------------------------ sources

const PATHS: readonly string[] = [
  'src/',
  'src/main/',
  'src/renderer/',
  'src/renderer/features/',
  'src/renderer/features/composer/',
  'src/renderer/features/composer/Composer.tsx',
  'src/renderer/features/composer/Editor.tsx',
  'src/renderer/features/composer/composer.css',
  'src/renderer/features/composer/controls/ControlsRow.tsx',
  'src/renderer/features/composer/controls/ModelControl.tsx',
  'src/renderer/features/composer/editor/core.ts',
  'src/renderer/features/composer/editor/doc.ts',
  'src/renderer/features/settings/SettingsDialog.tsx',
  'src/renderer/features/shell/TitleBar.tsx',
  'src/renderer/lib/settings.ts',
  'src/renderer/lib/shortcuts.ts',
  'src/renderer/styles/tokens.css',
  'src/renderer/ui/Menu.tsx',
  'src/renderer/ui/Popover.tsx',
  'src/shared/sessions.ts',
  'src/shared/settings.ts',
  'src/host/sessions/engine/engine.ts',
  'src/host/sessions/drivers/demo/index.ts',
  'docs/',
  'docs/architecture.md',
  'docs/design.md',
  'scripts/shot.ts',
  'tests/smoke/app.spec.ts',
  'package.json',
  'README.md',
];

function toHit(path: string): FileHit {
  const folder = path.endsWith('/');
  const clean = folder ? path.slice(0, -1) : path;
  return { path: clean, name: clean.slice(clean.lastIndexOf('/') + 1), folder };
}

/** How well `query` is found in `text`, as letters in order; -1 when it is not. Lower is better. */
function fuzzy(text: string, query: string): number {
  let at = -1;
  let gaps = 0;
  for (const char of query) {
    const next = text.indexOf(char, at + 1);
    if (next < 0) return -1;
    gaps += next - at - 1;
    at = next;
  }
  return gaps;
}

/** A small in-memory stand-in for the project's file search. */
export const searchFiles: FileSearch = (query, signal) =>
  new Promise((resolve) => {
    const wanted = query.toLowerCase();
    const found = PATHS.map(toHit)
      .map((hit) => {
        const inName = fuzzy(hit.name.toLowerCase(), wanted);
        const inPath = fuzzy(hit.path.toLowerCase(), wanted);
        return { hit, rank: inName >= 0 ? inName : inPath >= 0 ? 100 + inPath : -1 };
      })
      .filter((entry) => entry.rank >= 0)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.hit);
    // The real source answers from another process: a short wait keeps the page honest.
    const timer = setTimeout(() => resolve(found), 30);
    signal.addEventListener('abort', () => clearTimeout(timer));
  });

const TOOL_COMMANDS: Readonly<Record<ToolId, readonly string[]>> = {
  claude: ['compact', 'context', 'init', 'review', 'security-review', 'pr-comments'],
  codex: ['compact', 'diff', 'init', 'review', 'status'],
  opencode: ['compact', 'init', 'share', 'undo'],
  grok: ['compact', 'init'],
  antigravity: [],
  cursor: [],
};

export function commandsFor(tool: ToolId, run: (id: string) => void): readonly ComposerCommand[] {
  return [
    {
      id: 'thread.new',
      name: 'new',
      source: 'app',
      title: 'New thread',
      icon: 'square-pen',
      run: () => run('thread.new'),
    },
    {
      id: 'thread.clear',
      name: 'clear',
      source: 'app',
      title: 'Clear',
      icon: 'eraser',
      run: () => run('thread.clear'),
    },
    ...TOOL_COMMANDS[tool].map(
      (name): ComposerCommand => ({ id: `${tool}.${name}`, name, source: 'tool' }),
    ),
  ];
}

/**
 * Stands in for the app's attachment store. A file from the clipboard has no
 * place on disk (here: one named like a pasted picture); anything else does.
 */
export const attachSource: AttachSource = {
  pathOf: (file) =>
    /^image\.(png|jpe?g|gif|webp)$/.test(file.name) ? null : `C:/work/${file.name}`,
  storeImage: (_image, name) =>
    new Promise((resolve) => {
      setTimeout(() => resolve({ path: `C:/data/attachments/${Date.now()}-${name}`, name }), 120);
    }),
};

export const PROJECTS: readonly ProjectOption[] = [
  { id: 'p1', name: 'complot', path: 'C:/work/complot' },
  { id: 'p2', name: 'landing', path: 'C:/work/landing' },
  { id: 'p3', name: 'notes', path: 'D:/notes' },
];

export const BRANCHES: readonly BranchOption[] = [
  { name: 'main', isDefault: true },
  { name: 'release/0.2' },
  { name: 'feat/composer' },
  { name: 'feat/model-picker' },
  { name: 'fix/caret-after-chip' },
  { name: 'chore/dependencies' },
];

// ------------------------------------------------------------------- drafts

const SLOT = String.fromCharCode(0xfffc);

/** A 1x1 picture: enough for a chip to have a thumbnail on a page with no files. */
const DOT = 'data:image/gif;base64,R0lGODlhAQABAIAAAHd3dwAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';

export const DRAFT_TEXT: ComposerDraft = {
  text: 'Move the token math out of the row and cover it with a test.\nKeep the public names as they are.',
  chips: [],
};

export const DRAFT_ATTACHED: ComposerDraft = {
  text: `Compare ${SLOT} with ${SLOT} and tell me why the caret jumps. The log is in ${SLOT}, the folder is ${SLOT}, and this is what I pasted: ${SLOT}`,
  chips: [
    {
      kind: 'mention',
      id: 'f1',
      path: 'src/renderer/features/composer/editor/core.ts',
      name: 'core.ts',
      folder: false,
    },
    {
      kind: 'image',
      id: 'f2',
      path: 'C:/data/attachments/before.png',
      name: 'before.png',
      thumb: DOT,
    },
    {
      kind: 'file',
      id: 'f3',
      path: 'C:/work/logs/renderer.log',
      name: 'renderer.log',
      folder: false,
    },
    { kind: 'file', id: 'f4', path: 'C:/work/fixtures', name: 'fixtures', folder: true },
    { kind: 'text', id: 'f5', text: 'line of pasted text\n'.repeat(520) },
  ],
};

export const DRAFT_SHORT: ComposerDraft = { text: 'Also run the smoke tests', chips: [] };

export const DRAFT_LONG: ComposerDraft = {
  text: Array.from(
    { length: 28 },
    (_, n) => `${n + 1}. A line of a long draft, so the editor grows and then scrolls.`,
  ).join('\n'),
  chips: [],
};
