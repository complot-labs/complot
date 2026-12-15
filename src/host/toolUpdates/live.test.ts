/**
 * Real updates, the app's way, into scratch copies only. Each part downloads from the tool's
 * maker, so each is gated behind its own switch and never runs in the ordinary test pass:
 *
 * - `COMPLOT_CURSOR_LIVE=1`: copies `%LOCALAPPDATA%\cursor-agent` (launchers and the newest
 *   version, no download leftovers, no running markers) into `.tmp\live\cursor`, runs the plan the
 *   app makes for that copy, then asks the copy's own launcher for its version.
 *
 * OpenCode 1's npm install now moves to OpenCode 2's package, and Grok 2 updates by the app's
 * own steps (`grok-build.ts`); both were proven by hand on scratch copies (2026-12-15,
 * reports/tools4/upd-plain.md). Grok 1 updates by npm as before.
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
