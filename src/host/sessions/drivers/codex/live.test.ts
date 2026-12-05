/**
 * Against the installed tool, without spending a turn: probe, controls and
 * plan usage. Skipped unless COMPLOT_LIVE_CODEX=1; real turns are checked by
 * hand with `harness.ts` and replayed from `fixtures/`.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CodexDriver } from './index.ts';
import { silentLog } from './test-support.ts';

describe.skipIf(process.env.COMPLOT_LIVE_CODEX !== '1')('codex driver, live', () => {
  it('probes the tool, lists its controls and reads the plan usage', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'complot-codex-live-'));
    const driver = new CodexDriver({ cacheDir, log: silentLog, executableOverride: null });
    try {
      const probe = await driver.probe();
      expect(probe.state).toBe('ready');
      expect(probe.version).toMatch(/^\d+\.\d+\.\d+/);

      const controls = await driver.controls({});
      expect(controls.map((control) => control.id)).toEqual([
        'model',
        'effort',
        'approvalPolicy',
        'sandbox',
      ]);
      expect(controls.find((control) => control.id === 'approvalPolicy')?.value).toBe('untrusted');

      const limits = await driver.limits();
      expect(limits?.providerId).toBe('codex');
      expect(limits?.windows.length ?? 0).toBeGreaterThan(0);
    } finally {
      await driver.dispose();
      rmSync(cacheDir, { recursive: true, force: true });
    }
  }, 60_000);
});
