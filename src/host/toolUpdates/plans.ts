/**
 * How each installed coding tool is checked for a new version and how it is updated, by where
 * it was installed. Read from the executable the driver found (`ProviderStatus.path`) and the
 * package's own place on disk, nothing else.
 *
 * Verified on this computer on 2026-12-06 and again on 2026-12-14 (Codex, Grok, OpenCode, Cursor), with each tool's top-level `--help` (and
 * `help <command>` where the tool offers it), in the environment its driver uses. No update
 * command was run to see what it does, and none is run by a test.
 *
 * | Tool | Installed here | Checked against | Update command | Verified on |
 * |---|---|---|---|---|
 * | Claude Code | native installer, `%USERPROFILE%\.local\bin\claude.exe` | `https://downloads.claude.ai/claude-code-releases/latest` (the address the maker's own install script reads) | `claude update` ("Check for updates and install if available"; its help says package-manager installs update through the package manager, so an npm install runs `npm install -g @anthropic-ai/claude-code@latest`) | 2.1.337 |
 * | Codex | npm, `@openai/codex` (also the maker's standalone installer, checked only) | the npm registry | `npm install -g --prefix <its prefix> @openai/codex@latest` (its own `codex update` runs npm with no prefix) | 0.177.4 (2026-12-14) |
 * | Grok | npm, `@xai-official/grok` (its install script copies the binary to `%GROK_HOME%\bin`, else `%USERPROFILE%\.grok\bin`) | the npm registry; its next major, the maker's unified build, at `https://x.ai/cli/unified/latest-windows` | `npm install -g --prefix <its prefix> @xai-official/grok@latest` (README: "npm i -g @xai-official/grok@latest"); with its own installer, `grok update` | 1.0.112 (2026-12-14) |
 * | OpenCode | npm, `opencode-ai` | the npm registry; OpenCode 2 is `@opencode/cli` | `npm install -g --prefix <its prefix> opencode-ai@latest` (its own `opencode upgrade` runs npm with no prefix and was seen installing into npm's default prefix) | 1.19.6 (2026-12-14) |
 * | Antigravity | its own installer, `%LOCALAPPDATA%\agy\bin\agy.exe` | `…run.app/manifests/windows_<arch>.json` (the address the maker's own install script reads) | `agy update` ("Update CLI"; `agy help update` lists no option) | 1.4.4 |
 * | Cursor | its own installer, `%LOCALAPPDATA%\cursor-agent\versions\<date>-<commit>` | the version in the maker's own install script, `https://cursor.com/install?win32=true` | the app's own steps (`unpack.ts`): the package from `downloads.cursor.com`, unpacked beside the installed version; `agent update` is the command a person types | 2026.09.02-c22c1a3, updated for real on a scratch copy to 2026.12.14-b001b4d (2026-12-14) |
 *
 * The probes ran with the drivers' environment plus each tool's documented switch for its own
 * self-updater (`AGY_CLI_DISABLE_AUTO_UPDATE=true`, `--disable-auto-update`,
 * `DISABLE_AUTOUPDATER=1`, `OPENCODE_DISABLE_AUTOUPDATE=true`, `CODEX_MANAGED_BY_NPM=1`).
 * An update runs without them: it is the update the person asked for.
 *
 * How an update runs (2026-12-13): the same program with the same arguments a person would
 * type (`command`), started in the background by `runner.ts`: an executable directly, a `.cmd`
 * launcher (npm's, Codex's, Cursor's) through `cmd.exe /d /s /c`, never PowerShell and never a
 * terminal. Every one is started hidden with its output piped, so Windows gives the tree one
 * console with no window, and every console program it starts in turn (npm's `node`, a package's
 * install script, a PowerShell the launcher runs) shares that console and shows nothing either.
 * What no starting flag can hide is a program that asks Windows for a new console of its own
 * (`start`, a detached helper): Windows then opens a terminal window on the person's desktop,
 * whatever desktop the program was started on (tried with a desktop of its own: the console is
 * handed to the system's terminal on the person's). None of these commands does that as far as
 * their installed files show.
 *
 * What an update does to the tool while it runs, read from the installed files on 2026-12-13
 * (no update was run):
 * - Claude Code (native): keeps every version under `%USERPROFILE%\.local\share\claude\versions`
 *   and copies the newest over `claude.exe`, the file every session runs.
 * - Codex (npm): npm replaces `node_modules\@openai\codex`, whose platform package holds the
 *   `codex.exe` every session and the driver's own connection run.
 * - OpenCode (npm): npm replaces `node_modules\opencode-ai`, whose `bin\opencode.exe` every
 *   session runs.
 * - Grok (npm): its install script writes `grok-<version>.exe` beside the running one and swaps
 *   `grok.exe`, renaming a busy one aside.
 * - Antigravity: leaves the replaced `agy.exe` beside the new one as `agy.exe.<time>.old`.
 * - Cursor: puts each version in its own folder under `versions`.
 * So the app treats every tool alike (`checker.ts`): an update waits until no thread or agent of
 * that tool is working, closes the tool's idle processes, holds new sessions of that tool until
 * the tool has been read again, and only then lets them start, on the new version.
 */
import { existsSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import type { ProviderStatus } from '../../shared/sessions';
import type { Unpack } from './unpack';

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

/** A program and its arguments, as an update starts them. */
export interface Launch {
  /** An executable or a `.cmd` launcher by its path, or a bare name found on PATH (`npm.cmd`). */
  readonly file: string;
  readonly args: readonly string[];
  /**
   * Steps the app does itself instead of starting `file` (`unpack.ts`). `file` and `args` stay the
   * tool's own command, the one a person types when the app's way fails.
   */
  readonly unpack?: Unpack;
  /**
   * Steps the app runs one after another instead (`steps.ts`): an npm install moved to the
   * package of the tool's next major. `file` and `args` stay its install step.
   */
  readonly steps?: Steps;
}

/**
 * The move of an npm install to the package of the tool's next major, in its own prefix: what
 * the maker's own `opencode upgrade --major` does for npm (read from OpenCode 1.19.6's program,
 * 2026-12-14: `npm uninstall -g opencode-ai`, then `npm install -g @opencode/cli`, and when that
 * fails `npm install -g opencode-ai@<its version>`), with the prefix named. The old package goes
 * first because npm refuses the new one beside it: both own the `opencode` command (tried in a
 * scratch prefix: `EEXIST`, and the old install left as it was).
 */
export interface Steps {
  readonly remove: Launch;
  readonly install: Launch;
  /** Only when `install` failed: the version that was installed, back from npm's cache first. */
  readonly restore: Launch;
}

export interface Plan {
  readonly install: 'npm' | 'native' | 'other';
  readonly feed: Feed;
  /** What updates the tool; null when the app cannot. */
  readonly launch: Launch | null;
  /** The same as a PowerShell command line; null when the app cannot. */
  readonly command: string | null;
  /**
   * The folder the update writes to (npm's prefix, the tool's own folder), where a refused
   * write is told apart from a file in use; null when the app cannot update.
   */
  readonly folder: string | null;
  /** The major Complot was checked with, and its next one; absent for a dated version. */
  readonly major?: MajorCheck;
  /** An npm install whose next major ships as another package: what moves it there. */
  readonly move?: NpmMove;
}

/** An npm install, its package, and the package the tool's next major ships as. */
export interface NpmMove {
  readonly prefix: string;
  readonly from: string;
  readonly to: string;
  /** The npm the steps run: `npm.cmd`, or a stand-in in the tests (`test-hooks.ts`). */
  readonly npm?: string;
}

/**
 * The newest major a tool's driver was checked with, and where its maker publishes the next
 * major when the install's own feed does not carry it. A newer major is told on its row and
 * card and never offered as Update: what the app drives has not been checked with it. The next
 * major of any tool is found the same way: from the install's own feed when it carries it
 * (npm's `latest`, a manifest), and from `successor` when the maker moved it elsewhere.
 */
export interface MajorCheck {
  readonly checked: number;
  readonly successor: {
    readonly feed: Feed;
    /** The maker's own command for the new major, to copy. */
    readonly command: string;
    /** Its first start converts the tool's saved data. */
    readonly convertsData: boolean;
  } | null;
}

/**
 * Checked with (the versions installed here on 2026-12-14, the drivers' own tests and harness
 * runs): Claude Code 2.1, Codex 0.177, Grok 1.0, OpenCode 1.19, Antigravity 1.5. Cursor's
 * versions are dates, with no major.
 */
export const MAJORS: Readonly<Record<string, MajorCheck>> = {
  claude: { checked: 2, successor: null },
  codex: { checked: 0, successor: null },
  grok: {
    checked: 1,
    // The maker's "unified build" (`irm https://x.ai/cli/unified/install.ps1 | iex`) reads this
    // address for its newest version; it answered 2.0.21 on 2026-12-14, when npm's `latest` was
    // 1.0.112.
    successor: {
      feed: { kind: 'text', url: 'https://x.ai/cli/unified/latest-windows' },
      command: 'irm https://x.ai/cli/unified/install.ps1 | iex',
      convertsData: false,
    },
  },
  opencode: {
    // The driver works with OpenCode 1 and 2 (2.5.1 run with it in scratch homes on 2026-12-14).
    checked: 2,
    // OpenCode 2 is `@opencode/cli` on npm (2.5.1 on 2026-12-09), not `opencode-ai`. OpenCode 1.19
    // itself says "OpenCode 2 is available. Upgrade with `opencode upgrade --major`". Its first
    // start migrates OpenCode 1's database in place (seen in a scratch home on 2026-12-14: 20
    // tables became 37, three of OpenCode 1's gone). Every conversation stayed: listed, read and
    // resumed by OpenCode 2 with its id; OpenCode 1 still reads its own afterwards, never one
    // OpenCode 2 wrote or a turn OpenCode 2 added.
    successor: {
      feed: { kind: 'npm', package: '@opencode/cli' },
      command: 'opencode upgrade --major',
      convertsData: true,
    },
  },
  antigravity: { checked: 1, successor: null },
};

/** The npm package of each tool that ships as one (its next major's: `nextPackage`). */
const PACKAGES: Readonly<Record<string, string>> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  grok: '@xai-official/grok',
  opencode: 'opencode-ai',
};

export const CLAUDE_LATEST = 'https://downloads.claude.ai/claude-code-releases/latest';
export const CURSOR_INSTALL = 'https://cursor.com/install?win32=true';

/**
 * The machine's architecture as Cursor's install script tells it (its `Get-Architecture`, read
 * 2026-12-14): `PROCESSOR_ARCHITEW6432`, else `PROCESSOR_ARCHITECTURE`, ARM64 or x64. (The script also
 * asks WMI, for x64 PowerShell on an ARM64 machine; this host's own variables already say ARM64
 * there when it runs as arm64.)
 */
export function windowsArch(env: Readonly<Record<string, string | undefined>>): 'x64' | 'arm64' {
  const arch = env.PROCESSOR_ARCHITEW6432 ?? env.PROCESSOR_ARCHITECTURE ?? '';
  return arch.toUpperCase() === 'ARM64' ? 'arm64' : 'x64';
}
export function antigravityManifest(arch: string = process.arch): string {
  const platform = arch === 'arm64' ? 'windows_arm64' : 'windows_amd64';
  return `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${platform}.json`;
}

/** A path for a PowerShell command line: single-quoted, quotes doubled. */
export function quoted(path: string): string {
  return `'${path.replaceAll("'", "''")}'`;
}

/** An argument for a PowerShell command line: as it is when that is safe, else quoted. */
function argument(text: string): string {
  return /^[\w@./:=-]+$/.test(text) ? text : quoted(text);
}

/**
 * A launch written as a PowerShell command line: a program found on PATH by its name, any
 * other by its path after the call operator.
 */
export function commandLine(launch: Launch): string {
  const head = /[\\/]/.test(launch.file) ? `& ${quoted(launch.file)}` : launch.file;
  return [head, ...launch.args.map(argument)].join(' ');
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
 * `%GROK_HOME%\bin` (else `%USERPROFILE%\.grok\bin`), where the maker's own installer puts it too. The binary there
 * came from npm when the package sits under an npm prefix on PATH (or npm's default one).
 */
/**
 * Where Grok keeps its binary: `GROK_HOME`, else `~/.grok` (its package's `bin/postinstall.js`,
 * 1.0.112, read 2026-12-14), then `bin`.
 */
function grokBin(env: PlanContext['env']): string | null {
  const own = env.GROK_HOME?.trim();
  if (own) return join(own, 'bin');
  const home = env.USERPROFILE ?? '';
  return home === '' ? null : join(home, '.grok', 'bin');
}

function grokFromNpm(path: string, context: PlanContext): { prefix: string; name: string } | null {
  const bin = grokBin(context.env);
  if (bin === null || !under(path, bin)) return null;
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

/**
 * `npm install -g`, into the prefix the package sits in (npm's own default unless moved).
 * `npm.cmd`, not `npm`: in PowerShell a bare `npm` is npm's script, which the script policy can
 * stop; outside it, `npm.cmd` is what runs anyway.
 */
function npmUpdate(prefix: string, name: string): Launch {
  return { file: 'npm.cmd', args: ['install', '-g', '--prefix', prefix, `${name}@latest`] };
}

/**
 * The update command as a person types it: `npm`, not the `npm.cmd` the app runs so that
 * PowerShell's script policy cannot stop it.
 */
export function typedCommand(command: string): string {
  return command.replace(/(^|; )npm\.cmd /g, '$1npm ');
}

/** The npm package a tool's next major ships as, when it is another one. */
function nextPackage(id: string): string | null {
  const feed = MAJORS[id]?.successor?.feed;
  return feed?.kind === 'npm' && feed.package !== PACKAGES[id] ? feed.package : null;
}

/**
 * The steps that move an npm install to its next major's package, at the version the check read
 * (never `latest`, which could be a major nobody checked by the time it runs).
 */
export function moveLaunch(move: NpmMove, version: string, installed: string): Launch {
  const npm = (args: string[]): Launch => ({ file: move.npm ?? 'npm.cmd', args });
  const install = npm(['install', '-g', '--prefix', move.prefix, `${move.to}@${version}`]);
  return {
    ...install,
    steps: {
      remove: npm(['uninstall', '-g', '--prefix', move.prefix, move.from]),
      install,
      restore: npm([
        'install',
        '-g',
        '--prefix',
        move.prefix,
        '--prefer-offline',
        `${move.from}@${installed}`,
      ]),
    },
  };
}

/** A launch as PowerShell command lines: its steps one after another, else the program. */
export function launchLine(launch: Launch): string {
  const steps = launch.steps;
  return steps === undefined
    ? commandLine(launch)
    : [steps.remove, steps.install].map(commandLine).join('; ');
}

function updating(install: Plan['install'], feed: Feed, launch: Launch, folder: string): Plan {
  return { install, feed, launch, command: commandLine(launch), folder };
}

function checkedOnly(install: Plan['install'], feed: Feed): Plan {
  return { install, feed, launch: null, command: null, folder: null };
}

/**
 * How a tool is checked and updated, or null when the app does not check it (no version, no
 * known place, a tool the app does not know).
 */
export function planFor(provider: ProviderStatus, context: PlanContext = here): Plan | null {
  const plan = installPlan(provider, context);
  const major = MAJORS[provider.id];
  return plan === null || major === undefined ? plan : { ...plan, major };
}

function installPlan(provider: ProviderStatus, context: PlanContext): Plan | null {
  const path = provider.path;
  if (path === null || provider.version === null) return null;
  const id = provider.id;
  const npm = npmInstall(path) ?? (id === 'grok' ? grokFromNpm(path, context) : null);
  const next = nextPackage(id);
  // An install of the next major's package (OpenCode 2's `@opencode/cli`) updates within it.
  const npmName = next !== null && npm !== null && same(npm.name, next) ? next : PACKAGES[id];
  if (npmName !== undefined && npm !== null && same(npm.name, npmName)) {
    const feed: Feed = { kind: 'npm', package: npmName };
    switch (id) {
      case 'claude':
      case 'grok':
      case 'codex':
      case 'opencode': {
        // Every npm install is updated by npm itself, into the prefix the tool lives in, named in
        // full. Claude's help: package-manager installs update through the package manager.
        // Grok's README: "if installed via npm: npm i -g @xai-official/grok@latest". Codex's own
        // `codex update` and OpenCode's own `opencode upgrade` run the same npm install with no
        // prefix (read from their programs, 2026-12-14: `npm install -g @openai/codex`,
        // `npm install -g opencode-ai@<version>`), and OpenCode's was seen installing into npm's
        // default prefix from another one, whatever `npm_config_prefix` said. Neither does more
        // than that install for an npm install (OpenCode adds a line about OpenCode 2, which the
        // row says itself). Proven for real into a scratch prefix (`live.test.ts`).
        // OpenCode 1's install moves to OpenCode 2's package with the app's own steps
        // (`moveLaunch`), asked for apart from its updates.
        const plan = updating('npm', feed, npmUpdate(npm.prefix, npmName), npm.prefix);
        return next === null || npmName === next
          ? plan
          : { ...plan, move: { prefix: npm.prefix, from: npmName, to: next } };
      }
    }
  }
  const home = context.env.USERPROFILE ?? '';
  const local = context.env.LOCALAPPDATA ?? '';
  switch (id) {
    case 'claude': {
      const feed: Feed = { kind: 'text', url: CLAUDE_LATEST };
      const native = home !== '' && same(path, join(home, '.local', 'bin', 'claude.exe'));
      return native
        ? updating('native', feed, { file: path, args: ['update'] }, dirname(path))
        : checkedOnly('other', feed);
    }
    case 'antigravity': {
      const feed: Feed = { kind: 'json', url: antigravityManifest() };
      const native = local !== '' && under(path, join(local, 'agy', 'bin'));
      return native
        ? updating('native', feed, { file: path, args: ['update'] }, dirname(path))
        : checkedOnly('other', feed);
    }
    case 'cursor': {
      const feed: Feed = { kind: 'script', url: CURSOR_INSTALL };
      // `<root>\versions\<version>\node.exe`: the launcher sits in `<root>`.
      const root = dirname(dirname(dirname(path)));
      const launcher = join(root, 'agent.cmd');
      const native =
        same(dirname(dirname(path)), join(root, 'versions')) && context.exists(launcher);
      return native
        ? updating(
            'native',
            feed,
            // Not `agent update` itself: see unpack.ts for why, and what is done instead.
            {
              file: launcher,
              args: ['update'],
              unpack: {
                kind: 'cursor',
                script: CURSOR_INSTALL,
                root,
                arch: windowsArch(context.env),
              },
            },
            root,
          )
        : checkedOnly('other', feed);
    }
    case 'grok': {
      // The maker's own installer puts it in `%USERPROFILE%\.grok\bin`, and `grok update`
      // ("Check for updates or install a specific version") is its update. Its releases are
      // the ones on npm (the stable channel is `latest`).
      const feed: Feed = { kind: 'npm', package: '@xai-official/grok' };
      const bin = grokBin(context.env);
      const native = bin !== null && under(path, bin);
      return native
        ? updating('native', feed, { file: path, args: ['update'] }, dirname(path))
        : checkedOnly('other', feed);
    }
    case 'codex':
    case 'opencode': {
      // Installed some other way (a package manager of the system, a copy): the releases are
      // the same, the update is the person's to run where it came from.
      const name = PACKAGES[id];
      return name === undefined ? null : checkedOnly('other', { kind: 'npm', package: name });
    }
    default:
      return null;
  }
}
