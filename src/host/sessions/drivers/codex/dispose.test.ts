/**
 * The dispose contract (see ../../driver.ts) for the Codex driver, against the
 * recorded one-word conversation: nothing of the tool is left after dispose,
 * and nothing starts after it. Plus the one-shot generation, stopped by its
 * signal, against a harmless stand-in.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderDriver } from '../../driver.ts';
import { disposeContract, isRunning } from '../contract.test-suite.ts';
import { runGenerate } from './generate.ts';
import { countConnections, loadFixture, type Replay } from './replay.ts';
import { stringsFor } from './strings.ts';
import { replayDriver, testFolder } from './test-support.ts';

const played = new WeakMap<ProviderDriver, Replay>();

disposeContract({
  name: 'codex (recorded)',
  create: (context) => {
    const { driver, replay } = replayDriver(loadFixture('one-word'), {
      cacheDir: context.cacheDir,
    });
    played.set(driver, replay);
    return driver;
  },
  processes: (driver) => {
    const replay = played.get(driver);
    return replay ? countConnections(replay) : { started: 0, running: 0 };
  },
  cwd: testFolder(),
  controls: { model: 'gpt-6-luna', effort: 'low' },
});

describe('codex generation: stop', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      try {
        const pid = Number(readFileSync(join(folder, 'stand-in.pid'), 'utf8'));
        if (pid > 0 && isRunning(pid)) process.kill(pid);
      } catch {
        // never started
      }
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('stops the generating process by its PID when its signal aborts', {
    timeout: 20_000,
  }, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'complot-codex-stop-'));
    folders.push(folder);
    // A harmless stand-in: node, told to preload a script that writes its PID and idles.
    const preload = join(folder, 'stand-in.cjs');
    writeFileSync(
      preload,
      [
        `require('node:fs').writeFileSync(${JSON.stringify(join(folder, 'stand-in.pid'))}, String(process.pid));`,
        "process.on('uncaughtException', () => undefined);",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );
    const controller = new AbortController();
    const generating = runGenerate(
      {
        path: process.execPath,
        env: { NODE_OPTIONS: `--require "${preload.split(sep).join('/')}"` },
      },
      { purpose: 'threadTitle', input: 'Hello', cwd: null },
      {
        cacheDir: folder,
        model: null,
        effort: null,
        strings: stringsFor('en'),
        signal: controller.signal,
      },
    ).then(
      () => 'written',
      () => 'stopped',
    );
    const pid = await expect
      .poll(
        () => {
          try {
            return Number(readFileSync(join(folder, 'stand-in.pid'), 'utf8'));
          } catch {
            return 0;
          }
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0)
      .then(() => Number(readFileSync(join(folder, 'stand-in.pid'), 'utf8')));
    controller.abort();
    expect(await generating).toBe('stopped');
    expect(isRunning(pid)).toBe(false);
  });
});
