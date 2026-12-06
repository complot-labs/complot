/** The development replay: the built app plays a recording in place of the installed tool. */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replayedDriver } from './dev-replay.ts';
import { CodexDriver } from './index.ts';
import { Collector, silentLog, testFolder } from './test-support.ts';

const RECORDING = join(import.meta.dirname, 'fixtures', 'one-word.jsonl');

let driver: CodexDriver | null = null;
afterEach(async () => {
  await driver?.dispose();
  driver = null;
});

function played(): CodexDriver {
  driver = replayedDriver(
    CodexDriver,
    { cacheDir: testFolder(), log: silentLog, executableOverride: null, language: 'en' },
    RECORDING,
  );
  return driver;
}

describe('the development replay of Codex', () => {
  it('answers the shared questions from the recording, in any order and as often as asked', async () => {
    const codex = played();
    // Models first: in the recording they were asked on the session's connection, after the probe.
    expect((await codex.controls({})).length).toBeGreaterThan(0);
    expect(await codex.probe()).toMatchObject({ state: 'ready', version: '0.172.0' });
    expect(await codex.probe()).toMatchObject({ state: 'ready' });
  });

  it('plays the recorded session for every thread, and writes nothing itself', async () => {
    const codex = played();
    expect(codex.generate).toBeUndefined();
    // The plan's use read before any thread, as the app does: no session reads it again.
    expect((await codex.limits())?.windows.length).toBeGreaterThan(0);
    for (let thread = 0; thread < 2; thread++) {
      const seen = new Collector();
      const cwd = mkdtempSync(join(tmpdir(), 'complot-codex-replay-'));
      const session = await codex.open(seen.options({ cwd }));
      await session.send({ text: 'Reply with the single word: ok', attachments: [] });
      await seen.until((event) => event.type === 'turnEnded');
      expect(seen.of('textDone').at(-1)?.text).toBe('OK');
      await session.close();
    }
  });
});
