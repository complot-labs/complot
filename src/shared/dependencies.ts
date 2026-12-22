/**
 * A project's dependencies as a start needs them: whether the folder has any
 * installed, which package manager installs them (the one its lock file
 * names), and what an install run in a terminal came to. Pure: the host reads
 * the folder, the terminal reports the command, this decides.
 *
 * A thread's own copy of a project never has `node_modules` (git ignores it),
 * so a dev server started there fails, or worse, fetches its own tool first.
 * Nothing is installed by itself: the person presses once.
 */

export type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';

/** Lock files, in the order they decide when a folder holds more than one. */
const LOCK_FILES: readonly (readonly [string, PackageManager])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];

const INSTALL: Readonly<Record<PackageManager, string>> = {
  pnpm: 'pnpm install',
  yarn: 'yarn install',
  bun: 'bun install',
  npm: 'npm install',
};

export interface DependencyFiles {
  /** `package.json`, parsed; null when it is missing or not JSON. */
  readonly manifest: unknown;
  /** The names in the folder (its first level). */
  readonly names: readonly string[];
}

export interface Dependencies {
  /** The project lists packages and the folder has none installed. */
  readonly missing: boolean;
  readonly manager: PackageManager;
  /** The package manager's own install, as typed in a terminal. */
  readonly command: string;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * The package manager of a folder: the one its lock file belongs to, else the
 * one its `package.json` names (`packageManager`), else npm.
 */
export function packageManagerOf(files: DependencyFiles): PackageManager {
  const names = new Set(files.names.map((name) => name.toLowerCase()));
  for (const [file, manager] of LOCK_FILES) if (names.has(file)) return manager;
  const declared = record(files.manifest)?.packageManager;
  if (typeof declared === 'string') {
    const name = declared.split('@')[0];
    if (name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'npm') return name;
  }
  return 'npm';
}

export function installCommand(manager: PackageManager): string {
  return INSTALL[manager];
}

function listsPackages(manifest: Record<string, unknown>): boolean {
  for (const field of ['dependencies', 'devDependencies']) {
    const list = record(manifest[field]);
    if (list !== null && Object.keys(list).length > 0) return true;
  }
  return false;
}

/** What a start in this folder would find: null when the folder is no package at all. */
export function readDependencies(files: DependencyFiles): Dependencies | null {
  const manifest = record(files.manifest);
  if (manifest === null) return null;
  const manager = packageManagerOf(files);
  const installed = files.names.some((name) => name.toLowerCase() === 'node_modules');
  return {
    missing: listsPackages(manifest) && !installed,
    manager,
    command: installCommand(manager),
  };
}

/** What a refused hook lacked: the folder it ran in lists packages and has none installed. */
export interface MissingInstall {
  /** Where the packages go: the top of the repository, where git runs its hooks. */
  readonly folder: string;
  /** The package manager's own install, as typed in a terminal. */
  readonly command: string;
}

/** The install a folder waits for; null when it lists no packages, or has them. */
export function missingInstall(folder: string, found: Dependencies | null): MissingInstall | null {
  return found?.missing === true ? { folder, command: found.command } : null;
}

/** The same as an error's `data.install` says it. */
export function installOf(data: unknown): MissingInstall | null {
  const said = record(record(data)?.install);
  return typeof said?.folder === 'string' && typeof said.command === 'string'
    ? { folder: said.folder, command: said.command }
    : null;
}

/** What the terminal says of the command an install was started with. */
export interface InstallRun {
  /** The shell itself is still there. */
  readonly running: boolean;
  /** The shell reports its commands and their exit codes. */
  readonly integration: boolean;
  /** A command is in the foreground now. */
  readonly busy: boolean;
  /** The last command that ended since the install was started; null when none has. */
  readonly ended: { readonly exitCode: number | null } | null;
}

export type InstallOutcome = 'running' | 'done' | 'failed';

/**
 * What an install came to. It is over when its command ended (a shell that
 * reports commands says so) or when its terminal is gone; it worked when the
 * command said so, or, where no exit code is known, when the folder has its
 * packages now. A shell that reports nothing is done once the packages are
 * there: only the person, reading its terminal, knows more.
 */
export function installOutcome(run: InstallRun | null, missing: boolean): InstallOutcome {
  // The terminal is gone (closed by the person): the folder is the only witness.
  if (run === null || !run.running) return missing ? 'failed' : 'done';
  if (!run.integration) return missing ? 'running' : 'done';
  if (run.busy || run.ended === null) return 'running';
  if (run.ended.exitCode === 0) return missing ? 'failed' : 'done';
  if (run.ended.exitCode === null) return missing ? 'failed' : 'done';
  return 'failed';
}

/** What the tab does next: go on with the start, say the install failed, or keep waiting. */
export function afterInstall(outcome: InstallOutcome): 'start' | 'offerAgain' | 'wait' {
  if (outcome === 'done') return 'start';
  if (outcome === 'failed') return 'offerAgain';
  return 'wait';
}

/**
 * Whether its command ended an install, and not someone who closed or stopped its terminal over
 * it: half the packages are there then, and nothing goes on by itself. A shell that ends takes its
 * command along with no exit code.
 */
export function endedByItself(run: InstallRun | null): boolean {
  return run !== null && (run.running || (run.ended?.exitCode ?? null) !== null);
}
