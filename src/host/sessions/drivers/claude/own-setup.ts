/**
 * An agent starts with its own things alone, not with the person's whole setup of the tool:
 * their plugins, tool servers, hooks and global notes would travel in front of every turn it takes
 * (`SessionOptions.withoutPersonSetup`).
 *
 * What the SDK's documentation says each source brings (its "Control filesystem settings with
 * settingSources"): `user` the folder in the home (settings, hooks, plugins, CLAUDE.md, rules,
 * skills, user-scope servers); `project` and `local` those of the folder it works in, which for an
 * agent is its own workspace, with the approvals the person gave it there. So `user` is what is
 * left out, and these are kept by hand:
 *
 * - The rules that restrict: they go in the inline settings, a layer above every file. Read as
 *   they are written, never logged; a rule that allows is not carried, so nothing gets looser.
 * - The hooks that can stop a tool before it runs (`GUARDS`): one that blocks a command is a limit
 *   like a rule. They run outside the model and cost no turn; the others stay out.
 * - The folders the person gave the agent: their own CLAUDE.md is about that work, and loads with
 *   the documented variable.
 *
 * Whoever signs in through that file, or limits the tool in a way that cannot be told apart from
 * the rest, keeps it loaded: `null`, and the session opens as it always did.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Options, Settings } from '@anthropic-ai/claude-agent-sdk';

export interface OwnSetup {
  readonly settingSources: NonNullable<Options['settingSources']>;
  readonly settings: Settings;
  readonly env: Readonly<Record<string, string>>;
}

/** Settings a sign-in may rest on, and limits that are more than permission rules. */
const NEEDED = [
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
  'gcpAuthRefresh',
  'proxyAuthHelper',
  'forceLoginMethod',
  'forceLoginOrgUUID',
  'forceLoginGatewayUrl',
  'gatewayInternalNetworks',
  'modelOverrides',
  'sandbox',
  'autoMode',
  'disableAutoMode',
] as const;

/** Names in the file's `env` that say which service answers and how it is reached. */
const SERVICE_ENV =
  /^(?:ANTHROPIC_|AWS_|BEDROCK_|VERTEX_|GOOGLE_|GCLOUD_|CLOUD_ML_|CLOUDSDK_|AZURE_|CLAUDE_CODE_(?:USE|SKIP|OAUTH|API|CLIENT|CERT|PROXY|HOST)|CLAUDE_CONFIG_DIR$|(?:HTTPS?|ALL|NO)_PROXY$|NODE_|SSL_CERT)/i;

/** Permission keys that only restrict: carried as they are. */
const RESTRICTS = [
  'deny',
  'ask',
  'disableBypassPermissionsMode',
  'disableAutoMode',
  'blockReadsOutsideWorkingDirectories',
  'blockWritesOutsideWorkingDirectories',
  'denyInsteadOfPrompting',
] as const;
/** Permission keys that widen, set a mode the app sets itself, or are ignored in that file. */
const LEFT_OUT: readonly string[] = [
  'allow',
  'additionalDirectories',
  'defaultMode',
  'blockReadsExemptPaths',
  'workingDirectoriesAsGiven',
  'workingDirectoriesExclude',
];

/** Hook events that can refuse what a tool is about to do. */
const GUARDS = ['PreToolUse', 'PermissionRequest'] as const;

/** The person's hooks that guard; `null` when they cannot be read as hooks. */
function guardsOf(raw: unknown): Record<string, unknown> | null {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  const carried: Record<string, unknown> = {};
  for (const event of GUARDS) {
    const matchers = raw[event];
    if (matchers === undefined) continue;
    if (!Array.isArray(matchers)) return null;
    if (matchers.length > 0) carried[event] = matchers;
  }
  return carried;
}

/** The inline settings travel on the tool's command line: past this they stay in the file. */
const INLINE_LIMIT = 12_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A rule anchored at its file's folder (`Read(/x)`) means another place once it is moved. */
const anchored = (rule: unknown): boolean =>
  typeof rule !== 'string' || /\(\s*!?\s*\/(?!\/)/.test(rule);

/** The restricting part of the person's permissions; `null` when some of it cannot be moved. */
function restrictionsOf(raw: unknown): Record<string, unknown> | null {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  const carried: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (LEFT_OUT.includes(key)) continue;
    // A key this does not know may be a limit: the file stays loaded.
    if (!(RESTRICTS as readonly string[]).includes(key)) return null;
    if ((key === 'deny' || key === 'ask') && (!Array.isArray(value) || value.some(anchored))) {
      return null;
    }
    carried[key] = value;
  }
  return carried;
}

/** The person's global notes, reached a second time as a parent folder of the agent's own. */
function globalNotes(home: string): string[] {
  // The patterns are globs over forward slashes: a character with a meaning there is any one.
  const root = home.replaceAll('\\', '/').replace(/[()[\]{}*]/g, '?');
  return ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md']
    .flatMap((name) => [`${root}/${name}`, `${root}/.claude/${name}`])
    .concat(`${root}/.claude/rules/**`);
}

/**
 * How a session starts without the person's setup, or `null` when theirs has to stay.
 * `configDir`: the tool's configuration folder for this session (an added account has its own).
 */
export async function ownSetup(
  configDir: string | null,
  home: string = homedir(),
): Promise<OwnSetup | null> {
  const folder = configDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
  let settings: unknown = {};
  try {
    const text = await readFile(join(folder, 'settings.json'), 'utf8');
    if (text.trim() !== '') settings = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    // No file: nothing to carry. One that does not read may hold a limit.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  if (!isRecord(settings)) return null;
  const file = settings;
  if (NEEDED.some((key) => file[key] !== undefined)) return null;
  if (isRecord(file.env) && Object.keys(file.env).some((name) => SERVICE_ENV.test(name))) {
    return null;
  }
  const permissions = restrictionsOf(file.permissions);
  const guards = guardsOf(file.hooks);
  if (permissions === null || guards === null) return null;
  const inline: Settings = {
    ...(Object.keys(permissions).length === 0 ? {} : { permissions }),
    ...(Object.keys(guards).length === 0 ? {} : { hooks: guards as Settings['hooks'] }),
    // Their account's connectors are tool servers of the person's too.
    disableClaudeAiConnectors: true,
    claudeMdExcludes: globalNotes(home),
    // How long the tool keeps old conversations is the person's word for all of them: without it
    // this session would clean theirs by the tool's own default.
    ...(typeof file.cleanupPeriodDays === 'number'
      ? { cleanupPeriodDays: file.cleanupPeriodDays }
      : {}),
    ...(typeof file.autoMemoryEnabled === 'boolean'
      ? { autoMemoryEnabled: file.autoMemoryEnabled }
      : {}),
  };
  if (JSON.stringify(inline).length > INLINE_LIMIT) return null;
  return {
    settingSources: ['project', 'local'],
    settings: inline,
    env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' },
  };
}
