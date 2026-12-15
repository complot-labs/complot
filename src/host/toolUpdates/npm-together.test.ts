/**
 * What happens when two or three tools installed with npm update into the same global prefix at
 * the same moment, as Codex, Grok and OpenCode do on this computer (`%APPDATA%\npm`). Stand-in
 * packages (`scripts/lib/standin-npm.ts`) are installed from local tarballs into a scratch
 * prefix in this tree's `.tmp`, through the app's own runner (hidden, output piped, `npm.cmd`
 * through `cmd.exe`), round after round, two or three at once. After every round each package
 * must be whole: npm ended well, its record names the new version, every file is there with
 * the right payload, its after-install script ran, its command in the prefix answers with the
 * new version, and nothing half-written is left in `node_modules`.
 *
 * Heavy (dozens of npm runs): it runs only with `COMPLOT_NPM_TOGETHER=1`, inside a slot.
 * Nothing real is installed and nothing leaves this computer (the registry is an address that
 * answers nobody, and npm runs offline from the tarballs).
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  installArgs,
  installEnv,
  packStandIn,
  type StandInPackage,
} from '../../../scripts/lib/standin-npm';
import { startUpdate } from './runner';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SCRATCH = join(ROOT, '.tmp', `npm-together-${process.pid}`);
const PREFIX = join(SCRATCH, 'prefix');
const NAMES = ['standin-alpha', '@standin/beta', 'standin-gamma'] as const;
const ROUNDS = Number(process.env.COMPLOT_NPM_TOGETHER_ROUNDS ?? 12);

/** What is wrong with one package after a round; empty when it is whole. */
function faults(pkg: StandInPackage): string[] {
  const found: string[] = [];
  const dir = join(PREFIX, 'node_modules', ...pkg.name.split('/'));
  const record = join(dir, 'package.json');
  if (!existsSync(record)) return [`${pkg.name}: no package.json`];
  const version = (JSON.parse(readFileSync(record, 'utf8')) as { version?: string }).version;
  if (version !== pkg.version)
    found.push(`${pkg.name}: record says ${version}, not ${pkg.version}`);
  const parts = readdirSync(join(dir, 'lib')).filter((name) => name.startsWith('part-'));
  if (parts.length !== pkg.files) found.push(`${pkg.name}: ${parts.length} of ${pkg.files} files`);
  const payload = join(dir, 'lib', 'payload.bin');
  if (!existsSync(payload) || statSync(payload).size !== pkg.payload) {
    found.push(`${pkg.name}: payload missing or cut`);
  }
  if (!existsSync(join(dir, 'lib', `installed-${pkg.version}.txt`))) {
    found.push(`${pkg.name}: its after-install script did not run`);
  }
  for (const shim of [`${pkg.command}.cmd`, `${pkg.command}.ps1`, pkg.command]) {
    if (!existsSync(join(PREFIX, shim))) found.push(`${pkg.name}: no ${shim} in the prefix`);
  }
  try {
    const said = spawnSync(
      process.env.ComSpec ?? 'cmd.exe',
      ['/d', '/s', '/c', `""${join(PREFIX, `${pkg.command}.cmd`)}""`],
      { windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8', timeout: 30_000 },
    ).stdout.trim();
    if (said !== `${pkg.name} ${pkg.version}`)
      found.push(`${pkg.name}: its command said "${said}"`);
  } catch (error) {
    found.push(`${pkg.name}: its command failed (${(error as Error).message.split('\n')[0]})`);
  }
  return found;
}

/** Half-written leftovers npm stages beside a package while it replaces it. */
function leftovers(): string[] {
  const top = join(PREFIX, 'node_modules');
  const names = existsSync(top) ? readdirSync(top) : [];
  const scoped = existsSync(join(top, '@standin')) ? readdirSync(join(top, '@standin')) : [];
  return [...names, ...scoped].filter(
    (name) => name.startsWith('.') && name !== '.package-lock.json',
  );
}

async function install(pkg: StandInPackage, env: Record<string, string>) {
  const run = startUpdate(
    { file: 'npm.cmd', args: installArgs(pkg, PREFIX, SCRATCH) },
    { env, limitMs: 240_000 },
  );
  const end = await run.ended;
  return { pkg, end, output: run.output() };
}

describe.skipIf(process.platform !== 'win32' || process.env.COMPLOT_NPM_TOGETHER !== '1')(
  'npm updates into one prefix at the same moment',
  () => {
    afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

    it(
      `${ROUNDS} rounds of two or three npm updates at once leave every package whole`,
      async () => {
        rmSync(SCRATCH, { recursive: true, force: true });
        mkdirSync(PREFIX, { recursive: true });
        writeFileSync(join(SCRATCH, 'npmrc'), '');
        const env = installEnv(process.env);
        const report: string[] = [];
        // Round 0 puts every package in place, one after another, at 1.0.0.
        for (const name of NAMES) {
          const first = await install(packStandIn(SCRATCH, name, '1.0.0'), env);
          expect(first.end, first.output).toMatchObject({ how: 'exit', code: 0 });
        }
        let broken = 0;
        for (let round = 1; round <= ROUNDS; round++) {
          const version = `${round + 1}.0.0`;
          const together = round % 2 === 0 ? NAMES.slice(0, 2) : NAMES;
          const packages = together.map((name) => packStandIn(SCRATCH, name, version));
          const started = Date.now();
          const ends = await Promise.all(packages.map((pkg) => install(pkg, env)));
          const ms = Date.now() - started;
          const found: string[] = [];
          for (const { pkg, end, output } of ends) {
            if (end.how !== 'exit' || end.code !== 0) {
              found.push(
                `${pkg.name}: npm ended ${end.how} ${end.code}: ${output.trim().split('\n').slice(-3).join(' / ')}`,
              );
            }
            found.push(...faults(pkg));
          }
          found.push(...leftovers().map((name) => `left in node_modules: ${name}`));
          if (found.length > 0) broken++;
          report.push(
            `round ${round}: ${together.length} at once, ${ms} ms, ${found.length === 0 ? 'whole' : found.join('; ')}`,
          );
        }
        const lock = join(PREFIX, 'node_modules', '.package-lock.json');
        report.push(`hidden lockfile: ${existsSync(lock) ? 'present' : 'none'}`);
        writeFileSync(join(ROOT, '.tmp', 'npm-together-report.txt'), `${report.join('\n')}\n`);
        expect(broken, report.join('\n')).toBe(0);
      },
      30 * 60_000,
    );
  },
);
