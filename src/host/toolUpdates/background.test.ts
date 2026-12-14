/**
 * Every stand-in update run through the real runner, the way the app runs a tool's update,
 * while the system's window events are watched (`scripts/lib/window-watch.ts`): no console
 * window, no terminal window and no window of any program the update starts may be created
 * visible or shown. The watch proves it was looking by seeing a window of its own first. Each
 * stand-in ends the way the card will say it ends. Windows only; nothing real is updated.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  holdFile,
  STAND_IN_KINDS,
  type StandInKind,
  writeStandIn,
} from '../../../scripts/lib/standin-tools';
import { isConsoleWindow, type SeenWindow, watchWindows } from '../../../scripts/lib/window-watch';
import type { UpdateFailure } from '../../shared/toolUpdates';
import { classify } from './classify';
import { startUpdate } from './runner';

const FROM = '2.3.2';
const TO = '2.4.5';
/** The hang's limit; the others get time enough on a busy machine. */
const LIMIT_MS = 4_000;
const ROOM_MS = 40_000;
const QUESTION_MS = 1_500;

const expected: Record<StandInKind, UpdateFailure | null> = {
  clean: null,
  steps: null,
  elevation: { kind: 'elevation', code: 740 },
  locked: { kind: 'inUse', code: 1 },
  question: { kind: 'question' },
  hang: { kind: 'timeout', afterMs: LIMIT_MS },
  children: null,
  network: { kind: 'network', code: 1 },
  missing: { kind: 'missing', program: 'npm' },
};

/** What the person would have seen: a console's or a console program's window, shown. */
function flashes(seen: readonly SeenWindow[]): SeenWindow[] {
  return seen.filter(
    (window) => isConsoleWindow(window) && (window.visible || window.event === 'show'),
  );
}

/** Processes still running that the update started (children of its first process). */
function childrenOf(pid: number): string {
  return execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} OR ProcessId=${pid}" | ForEach-Object { $_.Name }`,
    ],
    { windowsHide: true, encoding: 'utf8' },
  ).trim();
}

const windows = process.platform === 'win32' ? describe : describe.skip;

windows('an update in the background', () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'complot-update-stand-ins-'));
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  for (const kind of STAND_IN_KINDS) {
    it(`${kind}: opens no window and ends as the card says`, { timeout: 60_000 }, async () => {
      const tool = writeStandIn(folder, kind, { from: FROM, to: TO });
      const release = kind === 'locked' ? await holdFile(tool.target) : () => undefined;
      const watch = await watchWindows();
      try {
        expect(await watch.control(), 'the watch sees a window of its own').toBe(true);
        const launch = { file: tool.path, args: ['update'] };
        const progress: number[] = [];
        const started = performance.now();
        const limitMs = kind === 'hang' ? LIMIT_MS : ROOM_MS;
        const update = startUpdate(launch, {
          limitMs,
          questionMs: QUESTION_MS,
          onProgress: (percent) => progress.push(percent),
        });
        const end = await update.ended;
        const ms = performance.now() - started;
        // Late windows of anything it started would still arrive: a moment more of watching.
        await new Promise((resolve) => setTimeout(resolve, 500));
        const seen = watch.stop();
        expect(flashes(seen), JSON.stringify(seen, null, 1)).toEqual([]);

        const output = update.output();
        const failure = classify({ end, output, launch, folder, limitMs });
        expect(failure, output).toEqual(expected[kind]);
        const version = readFileSync(tool.versionFile, 'utf8').trim();
        expect(version).toBe(expected[kind] === null ? TO : FROM);
        if (kind === 'steps') expect(progress).toEqual([12, 37, 64, 88, 100]);
        else expect(progress).toEqual([]);
        if (kind === 'children') expect(output).toMatch(/Preparing files[\s\S]*Unpacking/);
        if (kind === 'question') {
          expect(ms).toBeLessThan(ROOM_MS);
          expect(output).toMatch(/Replace the installed version\? \[y\/N\]/);
        }
        if (kind === 'hang' || kind === 'question') {
          // Stopped with everything it started: no waiting `ping` left behind.
          expect(update.pid).not.toBeNull();
          expect(childrenOf(update.pid ?? 0)).toBe('');
        }
      } finally {
        watch.stop();
        release();
      }
    });
  }
});
