/**
 * Codex never updates itself in the ways the app starts it. Its only update check on start is
 * its full-screen interface's (it asks, "Update now" or "Skip"), and its background service
 * (`app-server daemon`) is the only part that installs one by itself; the app starts neither.
 * Every start is `app-server`, `exec` or `--version`, with the marks Codex's own npm launcher
 * gives it. Nothing here starts Codex: a stand-in (node, told to preload a script) records
 * what it was started with and exits.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { EOL, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { processStarter } from './connection.ts';
import { runGenerate } from './generate.ts';
import { stringsFor } from './strings.ts';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface Seen {
  readonly command: string;
  readonly marked: string | null;
}

function standIn(): {
  executable: { path: string; env: Record<string, string> };
  seen: () => Seen[];
} {
  const folder = mkdtempSync(join(tmpdir(), 'complot-codex-marks-'));
  folders.push(folder);
  const record = join(folder, 'seen.jsonl');
  const preload = join(folder, 'stand-in.cjs');
  writeFileSync(
    preload,
    [
      "const { basename } = require('node:path');",
      `require('node:fs').appendFileSync(${JSON.stringify(record)}, JSON.stringify({`,
      '  command: basename(process.argv[1] ?? ""),',
      '  marked: process.env.CODEX_MANAGED_BY_NPM ?? null,',
      `}) + ${JSON.stringify(EOL)});`,
      'process.exit(0);',
    ].join(EOL),
  );
  return {
    executable: {
      path: process.execPath,
      env: {
        CODEX_MANAGED_BY_NPM: '1',
        NODE_OPTIONS: `--require "${preload.split(sep).join('/')}"`,
      },
    },
    seen: () => {
      try {
        return readFileSync(record, 'utf8')
          .split(EOL)
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as Seen);
      } catch {
        return [];
      }
    },
  };
}

describe('codex starts', () => {
  it('runs only the app server and `exec`, each with the marks of its npm launcher', async () => {
    const { executable, seen } = standIn();
    const log = { warn: () => undefined, info: () => undefined, debug: () => undefined };
    // Sessions, the model list and the usage reads all start through this starter.
    const server = processStarter(executable, log)({ cwd: tmpdir(), env: {} });
    await expect.poll(() => seen().length, { timeout: 15_000 }).toBe(1);
    await server.kill();
    // Thread titles and other short texts.
    await runGenerate(
      executable,
      { purpose: 'threadTitle', input: 'Hello', cwd: null },
      {
        cacheDir: folders[0] ?? tmpdir(),
        model: null,
        effort: null,
        strings: stringsFor('en'),
        signal: new AbortController().signal,
      },
    ).catch(() => undefined);
    expect(seen()).toEqual([
      { command: 'app-server', marked: '1' },
      { command: 'exec', marked: '1' },
    ]);
  });
});
