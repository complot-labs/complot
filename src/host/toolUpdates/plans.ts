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
 * | Grok 1 | npm, `@xai-official/grok` (its install script copies the binary to `%GROK_HOME%\bin`, else `%USERPROFILE%\.grok\bin`), or the maker's own installer (the same place) | the npm registry | `npm install -g --prefix <its prefix> @xai-official/grok@latest` (README: "npm i -g @xai-official/grok@latest"); with its own installer, `grok update` | 1.0.112 (2026-12-14) |
 * | Grok 2 | the same place, reached by the person's own `grok update --channel unified` | the maker's unified build, `https://x.ai/cli/unified/latest-windows` | the app's own steps (`grok-build.ts`): the build from x.ai, checked, put in place of `grok.exe`; the maker's line is `irm https://x.ai/cli/unified/install.ps1 \| iex` | 2.0.21, on a scratch copy (2026-12-15) |
 * | OpenCode | npm, `opencode-ai` (OpenCode 1) or `@opencode/cli` (OpenCode 2) | the npm registry's `@opencode/cli` | within `@opencode/cli`, `npm install -g --prefix <its prefix> @opencode/cli@latest`; from `opencode-ai`, the move of `moveLaunch` (its own `opencode upgrade` runs npm with no prefix and was seen installing into npm's default prefix) | 1.19.6 and 2.5.1 (2026-12-14) |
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
 * - Grok 1 (npm): its install script writes `grok-<version>.exe` beside the running one and swaps
 *   `grok.exe`, renaming a busy one aside.
 * - Grok 2: the app's steps write the new build beside `grok.exe` and rename it over, moving a
 *   busy one aside (`grok-build.ts`), as the maker's installer does.
 * - Antigravity: leaves the replaced `agy.exe` beside the new one as `agy.exe.<time>.old`.
 * - Cursor: puts each version in its own folder under `versions`.
 * So the app treats every tool alike (`checker.ts`): an update waits until no thread or agent of
 * that tool is working, closes the tool's idle processes, holds new sessions of that tool until
 * the tool has been read again, and only then lets them start, on the new version.
 */
import { existsSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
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
   * package the tool's newer versions ship as. `file` and `args` stay its install step.
   */
  readonly steps?: Steps;
}

/**
 * The move of an npm install to the package the tool's newer versions ship as, in its own prefix:
 * what the maker's own `opencode upgrade --major` does for npm (read from OpenCode 1.19.6's program,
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
  /**
   * An npm install whose newer versions ship as another package: what moves it there. Its
   * `launch` is then built at the version the check read (`launchAt`).
   */
  readonly move?: NpmMove;
}

/** An npm install, its package, and the package the tool's newer versions ship as. */
export interface NpmMove {
  readonly prefix: string;
  readonly from: string;
  readonly to: string;
  /** The npm the steps run: `npm.cmd`, or a stand-in in the tests (`test-hooks.ts`). */
  readonly npm?: string;
}

/** The npm package of each tool that ships as one. */
const PACKAGES: Readonly<Record<string, string>> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  grok: '@xai-official/grok',
  opencode: 'opencode-ai',
};

/**
 * The package a tool's newer versions ship as when it is another one. OpenCode 2 is
 * `@opencode/cli` on npm (2.5.1 on 2026-12-09), not `opencode-ai`, whose `latest` stays at 1.x;
 * the maker's install page names only `npm install -g @opencode/cli` for npm (opencode.ai/docs,
 * read 2026-12-15). Its first start migrates OpenCode 1's database in place (seen in a scratch
 * home on 2026-12-14: 20 tables became 37). Every conversation stayed: listed, read and resumed
 * by OpenCode 2 with its id. The driver works with both.
 */
const NEXT_PACKAGES: Readonly<Record<string, string>> = {
  opencode: '@opencode/cli',
};

export const CLAUDE_LATEST = 'https://downloads.claude.ai/claude-code-releases/latest';
export const CURSOR_INSTALL = 'https://cursor.com/install?win32=true';
/**
 * Grok 2's builds, the maker's unified build, read from its install script
 * (`https://x.ai/cli/unified/install.ps1`, read 2026-12-15): `latest-windows` names the version,
 * `agent-host-<version>-<platform>.exe` is the program, beside it `.gz` and `.sha256`. Only a
 * Grok 2 install is updated from here; npm's `@xai-official/grok` stays at 1.0.x.
 */
export const GROK_BUILDS = 'https://x.ai/cli/unified';
/** The maker's own line for the same build, as a person types it. */
export const GROK_INSTALL_LINE = 'irm https://x.ai/cli/unified/install.ps1 | iex';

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
 * Where Grok keeps its binary: `GROK_HOME`, else `~/.grok` (its package's `bin/postinstall.js`,
 * 1.0.112, read 2026-12-14), then `bin`.
 */
function grokBin(env: PlanContext['env']): string | null {
  const own = env.GROK_HOME?.trim();
  if (own) return join(own, 'bin');
  const home = env.USERPROFILE ?? '';
  return home === '' ? null : join(home, '.grok', 'bin');
}

/**
 * Grok 2 ("unified"; `grok --version` says `2.0.21 (…) [unified]`).
 *
 * The move from Grok 1 is the person's own choice, by the maker's own command: "If you already
 * use one of the two CLIs, update it instead: … The legacy Grok CLI: `grok update --channel
 * unified`", and back with `grok update --legacy-stable` (docs.grok.com/build/whats-new, read
 * 2026-12-15; the page has no date). The maker rolls it out per account: Grok 1.0.112's own text
 * says its stable build stays "off the unified rollout" unless the account is on it. So the app
 * never moves a Grok 1 install (its plan is npm's or its own `grok update`, `planFor`).
 *
 * A Grok 2 whose program is `<its home>\bin\grok.exe`, the file the app starts, is updated within
 * the unified build by putting the maker's newest build there (`grok-build.ts`). Its own
 * `grok update` did not move it on a scratch copy (2026-12-15: "Grok is not updating: config
 * defines no custom channel"). Whoever put it there, the same file is what a typed `grok` runs
 * afterwards: npm's `grok.cmd` starts `<home>\bin\grok.exe` whenever it exists (`grok-bootstrap.js`,
 * 1.0.112, read 2026-12-15). The app changes no PATH and no configuration.
 */
function grokPlan(path: string, version: string, context: PlanContext): Plan | null {
  if (!unifiedGrok(version)) return null;
  const bin = grokBin(context.env);
  if (bin === null || !under(path, bin) || !same(basename(path), 'grok.exe')) {
    // Grok 2 anywhere else: told, not updated.
    return checkedOnly('other', { kind: 'text', url: `${GROK_BUILDS}/latest-windows` });
  }
  return {
    install: grokFromNpm(path, context) === null ? 'native' : 'npm',
    feed: { kind: 'text', url: `${GROK_BUILDS}/latest-windows` },
    launch: {
      file: path,
      args: ['update'],
      unpack: { kind: 'grok', base: GROK_BUILDS, exe: path, arch: windowsArch(context.env) },
    },
    command: GROK_INSTALL_LINE,
    folder: dirname(path),
  };
}

/** Grok 2 and later, by the version it reports. */
function unifiedGrok(version: string): boolean {
  return Number.parseInt(version, 10) >= 2;
}

/**
 * Grok's npm package does not run from its own folder: its launcher copies the binary to
 * `%GROK_HOME%\bin` (else `%USERPROFILE%\.grok\bin`), where the maker's own installer puts it
 * too. The binary there came from npm when the package sits under an npm prefix on PATH (or
 * npm's default one).
 */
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

/** The npm package a tool's newer versions ship as, when it is another one. */
function nextPackage(id: string): string | null {
  return NEXT_PACKAGES[id] ?? null;
}

/**
 * The steps that move an npm install to the package its newer versions ship as, at the version
 * the check read (the one the row offered, not whatever `latest` is by the time it runs).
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

/**
 * What an update of this plan runs when the check read `version`: the move's steps at that
 * version for a plan that moves the install, else the plan's own launch.
 */
export function launchAt(plan: Plan, version: string | null, installed: string): Launch | null {
  if (plan.move === undefined || plan.launch === null || version === null) return plan.launch;
  return moveLaunch(plan.move, version, installed);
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
  const path = provider.path;
  if (path === null || provider.version === null) return null;
  const id = provider.id;
  if (id === 'grok') {
    const plan = grokPlan(path, provider.version, context);
    if (plan !== null) return plan;
  }
  const npm = npmInstall(path) ?? (id === 'grok' ? grokFromNpm(path, context) : null);
  const next = nextPackage(id);
  // An install of the newer package (OpenCode 2's `@opencode/cli`) updates within it.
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
        if (next === null || npmName === next) {
          return updating('npm', feed, npmUpdate(npm.prefix, npmName), npm.prefix);
        }
        // OpenCode 1's package: its newer versions are OpenCode 2's package, and its Update moves
        // the install there with the app's own steps (`moveLaunch`), at the version read.
        const move: NpmMove = { prefix: npm.prefix, from: npmName, to: next };
        const launch = moveLaunch(move, 'latest', provider.version);
        return {
          install: 'npm',
          feed: { kind: 'npm', package: next },
          launch,
          command: launchLine(launch),
          folder: npm.prefix,
          move,
        };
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
      // Grok 1 by the maker's own installer puts it in `%USERPROFILE%\.grok\bin`, and
      // `grok update` ("Check for updates or install a specific version") is its update. Its
      // releases are the ones on npm (the stable channel is `latest`). Anywhere else: told only.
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
