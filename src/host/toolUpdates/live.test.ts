/**
 * Real updates, the app's way, into scratch copies only. Each part downloads from the tool's
 * maker, so each is gated behind its own switch and never runs in the ordinary test pass:
 *
 * - `COMPLOT_CURSOR_LIVE=1`: copies `%LOCALAPPDATA%\cursor-agent` (launchers and the newest
 *   version, no download leftovers, no running markers) into `.tmp\live\cursor`, runs the plan the
 *   app makes for that copy, then asks the copy's own launcher for its version.
 *
 * Nothing here writes to a real install, home, configuration or sign-in: every program started
 * from a copy gets scratch folders through its own variables, and each part ends by listing every
 * file under the real folders written since it began (it must find none).
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import { newestVersion } from '../sessions/drivers/cursor';
import { planFor } from './plans';
import { updateEnvironment } from './runner';
import { startLaunch } from './unpack';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const LIVE = join(ROOT, '.tmp', 'live');

function provider(id: string, path: string, version: string): ProviderStatus {
  return {
    id,
    name: id,
    state: 'ready',
    reason: null,
    version,
    path,
    account: null,
    capabilities: [],
    missing: {},
  };
}

/** Every file under these folders written after `since`, at most `limit` of them. */
export function writtenSince(folders: readonly string[], since: number, limit = 50): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    if (found.length >= limit) return;
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      try {
        if (statSync(path).mtimeMs > since) found.push(path);
      } catch {
        // Gone while looked at.
      }
      if (entry.isDirectory() && !entry.isSymbolicLink()) walk(path);
      if (found.length >= limit) return;
    }
  };
  for (const folder of folders) if (existsSync(folder)) walk(folder);
  return found;
}

/** A program started the way `runner.ts` starts a `.cmd` launcher, waited for. */
function launcher(file: string, args: readonly string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(
    process.env.ComSpec ?? 'cmd.exe',
    ['/d', '/s', '/c', `""${file}" ${args.join(' ')}"`],
    { windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8', env, timeout: 120_000 },
  );
  return { code: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

describe.skipIf(process.env.COMPLOT_CURSOR_LIVE !== '1')(
  'Cursor’s update, for real, on a copy',
  () => {
    it(
      'puts the maker’s newest version beside the copied one, and the copy starts it',
      async () => {
        const real = join(process.env.LOCALAPPDATA ?? '', 'cursor-agent');
        const scratch = join(LIVE, 'cursor');
        const copy = join(scratch, 'cursor-agent');
        const since = Date.now();
        const report: string[] = [`began ${new Date(since).toISOString()}`];
        const newest = newestVersion(real);
        const current = newest === null ? null : basename(newest);
        expect(current, 'no Cursor install to copy').not.toBeNull();
        if (current === null) return;

        rmSync(scratch, { recursive: true, force: true });
        mkdirSync(join(copy, 'versions'), { recursive: true });
        for (const name of ['agent.cmd', 'agent.ps1', 'cursor-agent.cmd', 'cursor-agent.ps1']) {
          if (existsSync(join(real, name))) copyFileSync(join(real, name), join(copy, name));
        }
        cpSync(join(real, 'versions', current), join(copy, 'versions', current), {
          recursive: true,
          filter: (source) => !source.includes(`${sep}.running`),
        });
        report.push(`copied ${current} in ${Date.now() - since} ms`);

        const node = join(copy, 'versions', current, 'node.exe');
        const plan = planFor(provider('cursor', node, current), {
          env: process.env,
          exists: existsSync,
        });
        expect(plan?.launch?.unpack).toMatchObject({ kind: 'cursor', root: copy });
        const launch = plan?.launch;
        if (launch === undefined || launch === null) return;

        const began = Date.now();
        const marks: string[] = [];
        let last = -10;
        const run = startLaunch(launch, {
          limitMs: 30 * 60_000,
          onProgress: (percent) => {
            if (percent >= last + 10 || percent === 100) {
              last = percent;
              marks.push(`${percent}% at ${Date.now() - began} ms`);
            }
          },
        });
        const end = await run.ended;
        report.push(
          `update ended ${JSON.stringify(end)} after ${Date.now() - began} ms`,
          `progress: ${marks.join(', ')}`,
          'output:',
          run.output().trimEnd(),
        );

        const freshDir = newestVersion(copy);
        const fresh = freshDir === null ? null : basename(freshDir);
        report.push(`newest version in the copy: ${fresh}`);
        const { XDG_CONFIG_HOME: _xdg, ...plain } = process.env;
        const homes: NodeJS.ProcessEnv = {
          ...plain,
          CURSOR_CONFIG_DIR: join(scratch, 'config'),
          CURSOR_DATA_DIR: join(scratch, 'data'),
          TEMP: join(scratch, 'temp'),
          TMP: join(scratch, 'temp'),
        };
        mkdirSync(join(scratch, 'temp'), { recursive: true });
        const said = launcher(join(copy, 'agent.cmd'), ['--version'], homes);
        report.push(`agent.cmd --version from the copy: code ${said.code}, said "${said.out}"`);

        const touched = writtenSince([real, join(homedir(), '.cursor')], since);
        report.push(
          `files written under the real folders since it began: ${touched.length}`,
          ...touched,
        );
        writeFileSync(join(LIVE, 'cursor-report.txt'), `${report.join('\n')}\n`);

        expect(end, run.output()).toEqual({ code: 0, how: 'exit', error: null });
        expect(fresh).not.toBe(current);
        expect(said.out).toContain(fresh ?? '?');
        expect(touched).toEqual([]);
      },
      40 * 60_000,
    );
  },
);

/**
 * npm updates the app's way into one scratch prefix (`COMPLOT_NPM_LIVE=1`): every npm plan is
 * `npm.cmd install -g --prefix <the tool's prefix> <package>@latest`. No tool's own update command
 * is run here: `opencode upgrade`, run once from a scratch prefix on 2026-12-14, installed into
 * npm's default prefix instead. What the packages' own install scripts write was read first:
 * Grok's, `GROK_HOME` and its prefix; OpenCode's, its own package folder and the temp folder. Every home those programs and npm write to is a
 * scratch folder through its own variable: `GROK_HOME` (Grok's install script), the XDG folders
 * (OpenCode), npm's cache and prefix, and the system temp folder.
 */
describe.skipIf(process.env.COMPLOT_NPM_LIVE !== '1')(
  'npm updates, for real, in a scratch prefix',
  () => {
    const scratch = join(LIVE, 'npm');
    const prefix = join(scratch, 'prefix');
    const grokHome = join(scratch, 'grok-home');
    const home = join(scratch, 'home');
    const env: Record<string, string> = {
      ...updateEnvironment(),
      GROK_HOME: grokHome,
      XDG_DATA_HOME: join(home, 'data'),
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_CACHE_HOME: join(home, 'cache'),
      XDG_STATE_HOME: join(home, 'state'),
      TEMP: join(home, 'temp'),
      TMP: join(home, 'temp'),
      npm_config_cache: join(scratch, 'npm-cache'),
      npm_config_prefix: prefix,
      npm_config_update_notifier: 'false',
      npm_config_fund: 'false',
      npm_config_audit: 'false',
    };
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
    env[pathKey] = `${prefix};${env[pathKey] ?? ''}`;
    const user = homedir();
    const realFolders = [
      join(process.env.APPDATA ?? '', 'npm'),
      join(process.env.LOCALAPPDATA ?? '', 'npm-cache'),
      join(user, '.grok'),
      join(user, '.local', 'share', 'opencode'),
      join(user, '.local', 'state', 'opencode'),
      join(user, '.config', 'opencode'),
      join(user, '.cache', 'opencode'),
    ];
    const report: string[] = [];
    const context = { env, exists: existsSync };

    async function seed(spec: string): Promise<void> {
      const run = startLaunch(
        { file: 'npm.cmd', args: ['install', '-g', '--prefix', prefix, spec] },
        { env, limitMs: 20 * 60_000 },
      );
      const end = await run.ended;
      report.push(`seed ${spec}: ${JSON.stringify(end)}`);
      expect(end, run.output()).toEqual({ code: 0, how: 'exit', error: null });
    }

    function version(command: string): string {
      const said = launcher(join(prefix, `${command}.cmd`), ['--version'], env);
      return `${said.code}: ${said.out.split('\n').at(-1) ?? ''}`;
    }

    function grokPlan() {
      return planFor(provider('grok', join(grokHome, 'bin', 'grok.exe'), '1.0.111'), context);
    }

    function opencodePlan() {
      const path = join(prefix, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
      return planFor(provider('opencode', path, '1.19.5'), context);
    }

    it(
      'updates Grok from an older version with the plan the app makes for it',
      async () => {
        const since = Date.now();
        rmSync(scratch, { recursive: true, force: true });
        for (const dir of [prefix, grokHome, join(home, 'temp')])
          mkdirSync(dir, { recursive: true });
        await seed('@xai-official/grok@1.0.111');
        report.push(`grok --version after the seed: ${version('grok')}`);

        const plan = grokPlan();
        expect(plan?.launch).toEqual({
          file: 'npm.cmd',
          args: ['install', '-g', '--prefix', prefix, '@xai-official/grok@latest'],
        });
        if (!plan?.launch) return;
        const began = Date.now();
        const run = startLaunch(plan.launch, { env, limitMs: 20 * 60_000 });
        const end = await run.ended;
        report.push(
          `grok update ${JSON.stringify(end)} after ${Date.now() - began} ms`,
          run.output().trimEnd(),
        );
        report.push(`grok --version after the update: ${version('grok')}`);
        const touched = writtenSince(realFolders, since);
        report.push(`files written under the real folders: ${touched.length}`, ...touched);
        writeFileSync(join(LIVE, 'npm-report.txt'), `${report.join('\n')}\n`);
        expect(end, run.output()).toEqual({ code: 0, how: 'exit', error: null });
        expect(version('grok')).toMatch(/^0: .*1\.0\.(11[2-9]|1[2-9]\d)/);
        expect(touched).toEqual([]);
      },
      40 * 60_000,
    );

    it(
      'updates Grok and OpenCode in that one prefix at the same moment',
      async () => {
        const since = Date.now();
        await seed('@xai-official/grok@1.0.111');
        await seed('opencode-ai@1.19.5');
        report.push(`before: grok ${version('grok')}, opencode ${version('opencode')}`);
        const grok = grokPlan()?.launch;
        const opencode = opencodePlan()?.launch;
        expect(opencode).toEqual({
          file: 'npm.cmd',
          args: ['install', '-g', '--prefix', prefix, 'opencode-ai@latest'],
        });
        if (!grok || !opencode) return;
        const began = Date.now();
        const runs = [grok, opencode].map((launch) =>
          startLaunch(launch, { env, limitMs: 20 * 60_000 }),
        );
        const ends = await Promise.all(runs.map((run) => run.ended));
        report.push(`together, after ${Date.now() - began} ms:`);
        for (const [index, run] of runs.entries()) {
          report.push(`-- ${index === 0 ? 'grok' : 'opencode'}: ${JSON.stringify(ends[index])}`);
          report.push(run.output().trimEnd());
        }
        const after = { grok: version('grok'), opencode: version('opencode') };
        report.push(`after: grok ${after.grok}, opencode ${after.opencode}`);
        const leftovers = readdirSync(join(prefix, 'node_modules'), { recursive: false })
          .map(String)
          .filter((name) => name.startsWith('.'));
        report.push(`dot-folders left in node_modules: ${leftovers.join(', ') || 'none'}`);
        const touched = writtenSince(realFolders, since);
        report.push(`files written under the real folders: ${touched.length}`, ...touched);
        writeFileSync(join(LIVE, 'npm-report.txt'), `${report.join('\n')}\n`);
        expect(ends[0], runs[0]?.output()).toEqual({ code: 0, how: 'exit', error: null });
        expect(ends[1], runs[1]?.output()).toEqual({ code: 0, how: 'exit', error: null });
        expect(after.grok).toMatch(/^0: .*1\.0\.(11[2-9]|1[2-9]\d)/);
        expect(after.opencode).toMatch(/^0: 1\.19\.([6-9]|\d\d)|^0: 1\.(2\d|[3-9]\d)\./);
        expect(touched).toEqual([]);
      },
      60 * 60_000,
    );
  },
);
