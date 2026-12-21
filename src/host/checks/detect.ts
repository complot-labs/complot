/**
 * Which of a folder's own commands are checks.
 *
 * JavaScript and TypeScript: the scripts of `package.json` whose names say what they are (a type
 * check, a lint, a format check, tests, a general check), run with the package manager the lock
 * file names. The script itself is never rewritten: what runs is `<manager> run <name>`.
 * A script that never ends (a watcher, a dev server) is not a check, and neither is one whose
 * name or command says it writes somewhere (seed, deploy, migrate, publish, a database, a fix).
 *
 * Two more ecosystems, only where the detection is certain and the tool is on PATH: Go
 * (`go.mod`: `go vet ./...`, `go test ./...`) and Rust (`Cargo.toml`: `cargo check`,
 * `cargo test`).
 *
 * Read again at every use: a manifest that changed is read as it is now.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  CHECKS_LIMITS,
  type CheckKind,
  type CheckSpec,
  type ChecksConfig,
  type OwnCheck,
} from '../../shared/checks';
import { findExecutable } from '../git/process';

export type Manager = 'pnpm' | 'yarn' | 'bun' | 'npm';

/** Names of a script that say it writes somewhere, or is not a check at all. */
const WRITES = new Set([
  'seed',
  'seeds',
  'deploy',
  'migrate',
  'migration',
  'migrations',
  'publish',
  'release',
  'db',
  'database',
  'push',
  'upload',
  'sync',
  'reset',
  'drop',
  'clean',
  'fix',
  'write',
  'gen',
  'generate',
  'codegen',
  'install',
  'prepare',
  'build',
  'bump',
  'version',
  'commit',
  'ci',
]);

/** Names of a script that never ends by itself. */
const RUNS_ON = new Set(['watch', 'dev', 'start', 'serve', 'server', 'preview', 'storybook']);

/** Tests that need more than the folder (a browser, a server, a network) or write reports. */
const NOT_UNIT = new Set([
  'e2e',
  'integration',
  'cypress',
  'playwright',
  'coverage',
  'cov',
  'bench',
  'benchmark',
  'ui',
  'update',
  'snapshot',
  'snapshots',
  'visual',
  'perf',
  'load',
  'smoke',
  'debug',
]);

/** A command that writes somewhere: files fixed in place, a database, a deploy. */
const WRITING_COMMAND =
  /--write\b|--fix\b|(^|\s)-w(\s|$)|\bprisma\s+(migrate|db)\b|\bdrizzle-kit\s+(push|migrate)\b|\bknex\s+(migrate|seed)\b|\bsupabase\s+db\b|\b(npm|pnpm|yarn)\s+publish\b|\b(vercel|netlify|firebase|wrangler)\b|\bgh-pages\b|\bchangeset\s+(publish|version)\b/i;

/** A command that keeps running: a watcher or a server. */
const ENDLESS_COMMAND =
  /--watch\b|--watchAll(?!=false)\b|\bnodemon\b|\bvite(?!\s+build)(\s|$)|\bnext\s+(dev|start)\b|\bnuxt\s+dev\b|\bastro\s+dev\b|\bwebpack\s+serve\b|webpack-dev-server|\bhttp-server\b|\bserve(\s|$)|\bvitest\s+(watch|dev)\b|\bexpo\s+start\b|\breact-scripts\s+(start|test(?![^&|]*--watchAll=false))\b|\btsx\s+watch\b|\bconcurrently\b/i;

/** A command that runs tests. */
const TEST_COMMAND =
  /\b(test|tests|pytest|vitest|jest|mocha|ava|tap|playwright|cypress|node\s+--test)\b/i;

/** A script name this module will put on a command line. */
const SAFE_NAME = /^[\w:.@/-]{1,100}$/;

function segments(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[:\-_./@]/)
    .filter((part) => part !== '');
}

/**
 * What a script is, from its name and its command; null when it is not a check (it never ends,
 * it writes somewhere, or its name says nothing about checking).
 */
export function classifyScript(
  name: string,
  command: string,
): { readonly kind: CheckKind; readonly tests: boolean } | null {
  const parts = segments(name);
  const has = (word: string): boolean => parts.includes(word);
  if (parts.some((part) => RUNS_ON.has(part)) || ENDLESS_COMMAND.test(command)) return null;
  const checking = has('check') || has('lint');
  // `format` alone writes; `format:check` reads.
  if ((has('format') || has('fmt') || has('prettier')) && !checking) return null;
  if (parts.some((part) => WRITES.has(part)) || WRITING_COMMAND.test(command)) return null;

  if (has('typecheck') || has('tsc') || has('types') || (has('type') && has('check'))) {
    return { kind: 'types', tests: false };
  }
  if (has('lint') || has('eslint') || has('biome') || has('stylelint') || has('oxlint')) {
    return { kind: 'lint', tests: false };
  }
  if (has('format') || has('fmt') || has('prettier')) return { kind: 'format', tests: false };
  if (has('test') || has('tests') || has('unit') || has('spec') || has('vitest') || has('jest')) {
    if (parts.some((part) => NOT_UNIT.has(part))) return null;
    return { kind: 'test', tests: true };
  }
  const general = parts.join(':');
  if (
    general === 'check' ||
    general === 'checks' ||
    general === 'verify' ||
    general === 'validate' ||
    general === 'check:all'
  ) {
    return { kind: 'check', tests: TEST_COMMAND.test(command) };
  }
  return null;
}

/** The order checks run and are listed in: the quick ones first. */
const ORDER: Record<CheckKind, number> = {
  types: 0,
  lint: 1,
  format: 2,
  check: 3,
  test: 4,
  own: 5,
};

export function runLine(manager: Manager, script: string): string {
  return `${manager} run ${script}`;
}

/** Does `command` run the script `name` of the same package? */
function callsScript(command: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?${escaped}(?=$|[\\s&|;'"])|\\brun-[ps]\\b[^&|;]*\\s${escaped}(?=$|\\s)`,
  ).test(command);
}

/** The checks among a manifest's scripts. */
export function scriptChecks(
  scripts: Readonly<Record<string, unknown>>,
  manager: Manager,
): CheckSpec[] {
  const found: { spec: CheckSpec; body: string }[] = [];
  for (const [name, body] of Object.entries(scripts)) {
    if (typeof body !== 'string' || !SAFE_NAME.test(name)) continue;
    const what = classifyScript(name, body);
    if (what === null) continue;
    found.push({
      spec: {
        id: `script:${name}`,
        name,
        command: runLine(manager, name),
        kind: what.kind,
        found: true,
        tests: what.tests,
      },
      body,
    });
  }
  // A general check that runs other checks stands for them; one that runs tests among them is
  // only a shortcut, and its parts are run on their own.
  const general = found.filter((entry) => entry.spec.kind === 'check');
  const covered = new Set<string>();
  const shortcuts = new Set<string>();
  for (const check of general) {
    const parts = found.filter(
      (entry) => entry.spec.kind !== 'check' && callsScript(check.body, entry.spec.name),
    );
    if (parts.length === 0) continue;
    if (parts.some((entry) => entry.spec.tests) || check.spec.tests) {
      shortcuts.add(check.spec.id);
    } else {
      for (const entry of parts) covered.add(entry.spec.id);
    }
  }
  return found
    .filter((entry) => !covered.has(entry.spec.id) && !shortcuts.has(entry.spec.id))
    .map((entry) => entry.spec)
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.name.localeCompare(b.name))
    .slice(0, CHECKS_LIMITS.found);
}

const LOCKS: readonly (readonly [string, Manager])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];

export interface Files {
  readonly exists: (path: string) => boolean;
  readonly read: (path: string) => Promise<string>;
  /** Whether a program is on PATH. */
  readonly onPath: (program: string) => boolean;
}

const WINDOWS_PROGRAM = ['.exe', '.cmd', '.bat'];

export const realFiles: Files = {
  exists: existsSync,
  read: (path) => readFile(path, 'utf8'),
  onPath: (program) =>
    findExecutable(
      process.platform === 'win32' ? WINDOWS_PROGRAM.map((ext) => `${program}${ext}`) : [program],
      [],
    ).path !== null,
};

/** The folder and the ones above it, up to the repository's top (or the disk's). */
function upwards(folder: string, files: Files): string[] {
  const list: string[] = [];
  let at = folder;
  for (let depth = 0; depth < 12; depth++) {
    list.push(at);
    if (files.exists(join(at, '.git'))) break;
    const parent = dirname(at);
    if (parent === at) break;
    at = parent;
  }
  return list;
}

/** The package manager as the lock file says; then the manifest's own field; then npm. */
export function managerOf(folder: string, declared: unknown, files: Files): Manager {
  for (const at of upwards(folder, files)) {
    for (const [lock, manager] of LOCKS) if (files.exists(join(at, lock))) return manager;
  }
  if (typeof declared === 'string') {
    const name = declared.split('@')[0];
    if (name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'npm') return name;
  }
  return 'npm';
}

/** Whether the project's dependencies are installed: without them every script fails alike. */
function installed(folder: string, files: Files): boolean {
  return upwards(folder, files).some(
    (at) => files.exists(join(at, 'node_modules')) || files.exists(join(at, '.pnp.cjs')),
  );
}

export interface Detected {
  /** Found in the folder, before the person's choices. */
  readonly found: readonly CheckSpec[];
  /**
   * Found but left out because they cannot run here as things are: the dependencies are not
   * installed, or the package manager is not on PATH.
   */
  readonly unready: readonly CheckSpec[];
}

/** The folder's own checks, read now. */
export async function detectChecks(folder: string, files: Files = realFiles): Promise<Detected> {
  const found: CheckSpec[] = [];
  const unready: CheckSpec[] = [];

  const manifest = join(folder, 'package.json');
  if (files.exists(manifest)) {
    try {
      const text = await files.read(manifest);
      if (text.length <= 1024 * 1024) {
        const parsed = JSON.parse(text) as { scripts?: unknown; packageManager?: unknown };
        if (typeof parsed.scripts === 'object' && parsed.scripts !== null) {
          const manager = managerOf(folder, parsed.packageManager, files);
          const scripts = scriptChecks(parsed.scripts as Record<string, unknown>, manager);
          const ready = installed(folder, files) && files.onPath(manager);
          (ready ? found : unready).push(...scripts);
        }
      }
    } catch {
      // A manifest that cannot be read has no checks.
    }
  }

  if (files.exists(join(folder, 'go.mod')) && files.onPath('go')) {
    found.push(
      {
        id: 'go:vet',
        name: 'go vet',
        command: 'go vet ./...',
        kind: 'lint',
        found: true,
        tests: false,
      },
      {
        id: 'go:test',
        name: 'go test',
        command: 'go test ./...',
        kind: 'test',
        found: true,
        tests: true,
      },
    );
  }
  if (files.exists(join(folder, 'Cargo.toml')) && files.onPath('cargo')) {
    found.push(
      {
        id: 'cargo:check',
        name: 'cargo check',
        command: 'cargo check',
        kind: 'types',
        found: true,
        tests: false,
      },
      {
        id: 'cargo:test',
        name: 'cargo test',
        command: 'cargo test',
        kind: 'test',
        found: true,
        tests: true,
      },
    );
  }
  return { found, unready };
}

/** A command of the person's, as a check: a test when its name or its command says so. */
export function ownSpec(own: OwnCheck, index: number): CheckSpec {
  const tests = TEST_COMMAND.test(own.name) || TEST_COMMAND.test(own.command);
  return {
    id: `own:${index}`,
    name: own.name,
    command: own.command,
    kind: tests ? 'test' : 'own',
    found: false,
    tests,
  };
}

/** What runs for a folder: what was found, less what the person took out, plus their own. */
export function applyConfig(
  detected: Detected,
  config: ChecksConfig,
): { readonly checks: CheckSpec[]; readonly removed: CheckSpec[] } {
  const removed = new Set(config.removed);
  return {
    checks: [...detected.found.filter((spec) => !removed.has(spec.id)), ...config.own.map(ownSpec)],
    removed: [...detected.found, ...detected.unready].filter((spec) => removed.has(spec.id)),
  };
}
