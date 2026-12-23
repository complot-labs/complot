import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FirstStarts, letThrough } from './first-start';

let folder: string;
let tool: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'complot-first-start-'));
  tool = join(folder, 'tool.exe');
  writeFileSync(tool, 'x'.repeat(64));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

function world(large = 10) {
  const runs: string[] = [];
  const held: (() => void)[] = [];
  const clock = { at: 1_000 };
  const starts = new FirstStarts(
    (path) => {
      runs.push(path);
      return new Promise((resolve) => held.push(resolve));
    },
    () => clock.at,
    large,
  );
  return { runs, held, clock, starts };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('the first start of a large program', () => {
  it('is waited for, once for everyone who asks meanwhile', async () => {
    const { runs, held, clock, starts } = world();
    const both = Promise.all([starts.pass(tool), starts.pass(tool)]);
    await settle();
    expect(runs).toEqual([tool]);
    clock.at += 4_000;
    held[0]?.();
    expect(await both).toEqual([4_000, 4_000]);
    expect(await starts.pass(tool)).toBe(0);
    expect(runs).toHaveLength(1);
  });

  it('comes again when the program changed, and after a while', async () => {
    const { runs, held, clock, starts } = world();
    const first = starts.pass(tool);
    await settle();
    held[0]?.();
    await first;

    writeFileSync(tool, 'y'.repeat(80));
    utimesSync(tool, new Date(5_000), new Date(5_000));
    const changed = starts.pass(tool);
    await settle();
    expect(runs).toHaveLength(2);
    held[1]?.();
    await changed;

    clock.at += 5 * 60_000;
    const later = starts.pass(tool);
    await settle();
    expect(runs).toHaveLength(3);
    held[2]?.();
    await later;
  });

  it('is not asked for of a small program, nor of one that is not there', async () => {
    const { runs, starts } = world(1_000);
    expect(await starts.pass(tool)).toBe(0);
    expect(await starts.pass(join(folder, 'gone.exe'))).toBe(0);
    expect(runs).toEqual([]);
  });

  it('starts and ends a real one from a thread of its own', async () => {
    // This one runs the tests: as large as a tool.
    const took = await letThrough(process.execPath);
    expect(took).toBeGreaterThanOrEqual(0);
    expect(await letThrough(process.execPath)).toBe(0);
  });
});
