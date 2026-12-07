/**
 * How each installed coding tool is checked for a new version and how it is updated, by where
 * it was installed. Read from the executable the driver found (`ProviderStatus.path`) and the
 * package's own place on disk, nothing else.
 *
 * Verified on this computer on 2026-12-06, with each tool's top-level `--help` (and
 * `help <command>` where the tool offers it), in the environment its driver uses. No update
 * command was run to see what it does, and none is run by a test.
 *
 * | Tool | Installed here | Checked against | Update command | Verified on |
 * |---|---|---|---|---|
 * | Claude Code | native installer, `%USERPROFILE%\.local\bin\claude.exe` | `https://downloads.claude.ai/claude-code-releases/latest` (the address the maker's own install script reads) | `claude update` ("Check for updates and install if available"; its help says package-manager installs update through the package manager, so an npm install runs `npm install -g @anthropic-ai/claude-code@latest`) | 2.1.337 |
 * | Codex | npm, `@openai/codex` | the npm registry | `codex update` through its npm launcher ("Update Codex to the latest version"; `codex help update` offers no check-only option) | 0.172.0 |
 * | Grok | npm, `@xai-official/grok` (its launcher copies the binary to `%USERPROFILE%\.grok\bin`) | the npm registry. Its own check-only way, `grok update --check` ("Check for updates without installing"), is not used: it was not run, so what it prints is unverified | `npm install -g @xai-official/grok@latest`, as its package README says for an npm install; with its own installer, `grok update` | 1.0.96 |
 * | OpenCode | npm, `opencode-ai` | the npm registry | `opencode upgrade` ("upgrade opencode to the latest or a specific version") | 1.19.0 |
 * | Antigravity | its own installer, `%LOCALAPPDATA%\agy\bin\agy.exe` | `…run.app/manifests/windows_<arch>.json` (the address the maker's own install script reads) | `agy update` ("Update CLI"; `agy help update` lists no option) | 1.4.4 |
 * | Cursor | its own installer, `%LOCALAPPDATA%\cursor-agent\versions\<date>-<commit>` | the version in the maker's own install script, `https://cursor.com/install?win32=true` | `agent update` through the launcher beside `versions` ("Update Cursor Agent to the latest version") | 2026.09.02-c22c1a3 |
 *
 * The probes ran with the drivers' environment plus each tool's documented switch for its own
 * self-updater (`AGY_CLI_DISABLE_AUTO_UPDATE=true`, `--disable-auto-update`,
 * `DISABLE_AUTOUPDATER=1`, `OPENCODE_DISABLE_AUTOUPDATE=true`, `CODEX_MANAGED_BY_NPM=1`).
 * An update runs in a terminal without them: it is the update the person asked for.
 */
import { existsSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import type { ProviderStatus } from '../../shared/sessions';

/** Where the newest version is read. */
export type Feed =
  /** The npm registry's `latest` tag of the package. */
  | { readonly kind: 'npm'; readonly package: string }
  /** A text file that is the version. */
  | { readonly kind: 'text'; readonly url: string }
  /** A JSON document with a `version` field. */
  | { readonly kind: 'json'; readonly url: string }
  /** An install script that names the version it installs (`$version = '…'`). */
  | { readonly kind: 'script'; readonly url: string };

export interface Plan {
  readonly install: 'npm' | 'native' | 'other';
  readonly feed: Feed;
  /** A PowerShell command line that updates the tool; null when the app cannot. */
  readonly command: string | null;
}

/** The npm package of each tool that ships as one. */
const PACKAGES: Readonly<Record<string, string>> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  grok: '@xai-official/grok',
  opencode: 'opencode-ai',
};

export const CLAUDE_LATEST = 'https://downloads.claude.ai/claude-code-releases/latest';
export const CURSOR_INSTALL = 'https://cursor.com/install?win32=true';
export function antigravityManifest(arch: string = process.arch): string {
  const platform = arch === 'arm64' ? 'windows_arm64' : 'windows_amd64';
  return `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${platform}.json`;
}

/** A path for a PowerShell command line: single-quoted, quotes doubled. */
export function quoted(path: string): string {
  return `'${path.replaceAll("'", "''")}'`;
}

export interface PlanContext {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly exists: (path: string) => boolean;
}

const here: PlanContext = { env: process.env, exists: existsSync };

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function under(path: string, folder: string): boolean {
  const base = folder.endsWith(sep) ? folder : `${folder}${sep}`;
  return path.toLowerCase().startsWith(base.toLowerCase());
}

/** `C:\…\npm\node_modules\@openai\codex\node_modules\…\codex.exe` → the prefix and the package. */
export function npmInstall(path: string): { prefix: string; name: string } | null {
  const marker = `${sep}node_modules${sep}`;
  const at = path.toLowerCase().indexOf(marker);
  if (at < 0) return null;
  const prefix = path.slice(0, at);
  const rest = path.slice(at + marker.length).split(sep);
  const [first = '', second = ''] = rest;
  const name = first.startsWith('@') ? `${first}/${second}` : first;
  return name === '' || name === '/' ? null : { prefix, name };
}

/**
 * Grok's npm package does not run from its own folder: its launcher copies the binary to
 * `%USERPROFILE%\.grok\bin`, where the maker's own installer puts it too. The binary there
 * came from npm when the package sits under an npm prefix on PATH (or npm's default one).
 */
function grokFromNpm(path: string, context: PlanContext): { prefix: string; name: string } | null {
  const home = context.env.USERPROFILE ?? '';
  if (home === '' || !under(path, join(home, '.grok', 'bin'))) return null;
  const raw = context.env.PATH ?? context.env.Path ?? '';
  const dirs = raw
    .split(';')
    .map((dir) => dir.trim().replace(/^"|"$/g, ''))
    .filter((dir) => dir !== '');
  if (context.env.APPDATA) dirs.push(join(context.env.APPDATA, 'npm'));
  for (const dir of dirs) {
    const record = join(dir, 'node_modules', '@xai-official', 'grok', 'package.json');
    if (context.exists(join(dir, 'grok.cmd')) && context.exists(record)) {
      return { prefix: dir, name: '@xai-official/grok' };
    }
  }
  return null;
}

/** `npm install -g`, into the prefix the package sits in (npm's own default unless moved). */
function npmUpdate(prefix: string, name: string, context: PlanContext): string {
  const own = context.env.APPDATA ? join(context.env.APPDATA, 'npm') : '';
  const where = same(prefix, own) ? '' : ` --prefix ${quoted(prefix)}`;
  return `npm.cmd install -g${where} ${name}@latest`;
}

/**
 * The update command as a person types it: `npm`, not the `npm.cmd` the app runs so that
 * PowerShell's script policy cannot stop it.
 */
export function typedCommand(command: string): string {
  return command.replace(/^npm\.cmd /, 'npm ');
}

/**
 * How a tool is checked and updated, or null when the app does not check it (no version, no
 * known place, a tool the app does not know).
 */
export function planFor(provider: ProviderStatus, context: PlanContext = here): Plan | null {
  const path = provider.path;
  if (path === null || provider.version === null) return null;
  const id = provider.id;
  const npmName = PACKAGES[id];
  const npm = npmInstall(path) ?? (id === 'grok' ? grokFromNpm(path, context) : null);
  if (npmName !== undefined && npm !== null && same(npm.name, npmName)) {
    const feed: Feed = { kind: 'npm', package: npmName };
    switch (id) {
      case 'claude':
      case 'grok':
        // Claude's help: package-manager installs update through the package manager. Grok's
        // README: "if installed via npm: npm i -g @xai-official/grok@latest".
        return { install: 'npm', feed, command: npmUpdate(npm.prefix, npmName, context) };
      case 'codex': {
        // Through its npm launcher, which tells Codex it is managed by npm.
        const shim = join(npm.prefix, 'codex.cmd');
        return {
          install: 'npm',
          feed,
          command: context.exists(shim) ? `& ${quoted(shim)} update` : null,
        };
      }
      case 'opencode':
        return { install: 'npm', feed, command: `& ${quoted(path)} upgrade` };
    }
  }
  const home = context.env.USERPROFILE ?? '';
  const local = context.env.LOCALAPPDATA ?? '';
  switch (id) {
    case 'claude': {
      const feed: Feed = { kind: 'text', url: CLAUDE_LATEST };
      const native = home !== '' && same(path, join(home, '.local', 'bin', 'claude.exe'));
      return native
        ? { install: 'native', feed, command: `& ${quoted(path)} update` }
        : { install: 'other', feed, command: null };
    }
    case 'antigravity': {
      const feed: Feed = { kind: 'json', url: antigravityManifest() };
      const native = local !== '' && under(path, join(local, 'agy', 'bin'));
      return native
        ? { install: 'native', feed, command: `& ${quoted(path)} update` }
        : { install: 'other', feed, command: null };
    }
    case 'cursor': {
      const feed: Feed = { kind: 'script', url: CURSOR_INSTALL };
      // `<root>\versions\<version>\node.exe`: the launcher sits in `<root>`.
      const root = dirname(dirname(dirname(path)));
      const launcher = join(root, 'agent.cmd');
      const native =
        same(dirname(dirname(path)), join(root, 'versions')) && context.exists(launcher);
      return native
        ? { install: 'native', feed, command: `& ${quoted(launcher)} update` }
        : { install: 'other', feed, command: null };
    }
    case 'grok': {
      // The maker's own installer puts it in `%USERPROFILE%\.grok\bin`, and `grok update`
      // ("Check for updates or install a specific version") is its update. Its releases are
      // the ones on npm (the stable channel is `latest`).
      const feed: Feed = { kind: 'npm', package: '@xai-official/grok' };
      const native = home !== '' && under(path, join(home, '.grok', 'bin'));
      return native
        ? { install: 'native', feed, command: `& ${quoted(path)} update` }
        : { install: 'other', feed, command: null };
    }
    case 'codex':
    case 'opencode': {
      // Installed some other way (a package manager of the system, a copy): the releases are
      // the same, the update is the person's to run where it came from.
      const name = PACKAGES[id];
      return name === undefined
        ? null
        : { install: 'other', feed: { kind: 'npm', package: name }, command: null };
    }
    default:
      return null;
  }
}
