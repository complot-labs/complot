import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../../shared/sessions';
import type { DriverContext, ProviderProbe } from '../driver';
import { sessionStrings } from '../strings';
import { ProviderRegistry } from './providers';
import { ManualDriver, silent } from './testing';

/** A tool whose every look waits until the test answers it (or fails it). */
class HeldDriver extends ManualDriver {
  readonly asks: {
    answer: (said?: Partial<ProviderProbe>) => void;
    fail: (error: Error) => void;
  }[] = [];

  override probe(): Promise<ProviderProbe> {
    return new Promise<ProviderProbe>((resolve, reject) => {
      this.asks.push({
        answer: (said = {}) =>
          void super.probe().then((probe) => resolve({ ...probe, ...said }), reject),
        fail: reject,
      });
    });
  }
}

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function registry(
  drivers: Record<string, HeldDriver>,
  options: { cacheFile?: string; retryDelaysMs?: readonly number[] } = {},
) {
  const changes: (readonly ProviderStatus[])[] = [];
  const providers = new ProviderRegistry({
    loaders: Object.fromEntries(
      Object.entries(drivers).map(([id, driver]) => [id, async () => ({ default: () => driver })]),
    ),
    context: (id): DriverContext => ({
      cacheDir: join('C:/nowhere', id),
      log: silent,
      executableOverride: null,
    }),
    log: silent,
    strings: () => sessionStrings.en,
    onChange: (statuses) => changes.push(statuses),
    retryDelaysMs: options.retryDelaysMs ?? [],
    ...(options.cacheFile === undefined ? {} : { cacheFile: options.cacheFile }),
  });
  return { providers, changes };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const stateOf = (list: readonly ProviderStatus[] | undefined, id: string) =>
  list?.find((status) => status.id === id)?.state;

describe('the tools at start', () => {
  it('answers at once with every tool being looked at, then each tool as its look lands', async () => {
    const fast = new HeldDriver('fast', 'Fast');
    const slow = new HeldDriver('slow', 'Slow');
    const { providers, changes } = registry({ fast, slow });
    await providers.load();
    const looking = providers.probe();
    await tick();

    // Nothing answered yet: the list is there anyway, each tool being looked at.
    expect(providers.statuses().map((s) => s.state)).toEqual(['checking', 'checking']);

    fast.asks[0]?.answer();
    await tick();
    // One slow tool does not hold the others.
    expect(changes).toHaveLength(1);
    expect(stateOf(changes[0], 'fast')).toBe('ready');
    expect(stateOf(changes[0], 'slow')).toBe('checking');

    slow.asks[0]?.answer();
    await looking;
    expect(stateOf(changes.at(-1), 'slow')).toBe('ready');
  });

  it('starts from what the last run knew, kept on disk, while each tool is looked at again', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'providers-'));
    folders.push(folder);
    const cacheFile = join(folder, 'cache', 'providers.json');
    const first = registry({ tool: new HeldDriver('tool', 'Tool') }, { cacheFile });
    await first.providers.load();
    const driver = new HeldDriver('tool', 'Tool');
    const firstLook = first.providers.probe();
    await tick();
    // The first registry's driver answers: what it said is kept.
    const held = (first.providers.driver('tool') as HeldDriver).asks[0];
    held?.answer();
    await firstLook;

    const second = registry({ tool: driver }, { cacheFile });
    await second.providers.load();
    expect(second.providers.status('tool')).toMatchObject({ state: 'ready', version: '1.0.0' });
    // A look in progress does not change what is shown.
    const looking = second.providers.probe();
    await tick();
    expect(second.providers.status('tool')?.state).toBe('ready');
    driver.asks[0]?.answer();
    await looking;
  });

  it('never writes who is signed in, and takes out what an earlier build wrote', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'providers-'));
    folders.push(folder);
    const cacheFile = join(folder, 'providers.json');
    const driver = new HeldDriver('tool', 'Tool');
    const { providers } = registry({ tool: driver }, { cacheFile });
    await providers.load();
    const looking = providers.probe();
    await tick();
    driver.asks[0]?.answer({ account: { label: 'ana.lopez@example.com', plan: 'Plus' } });
    await looking;
    // Read from the tool while the app runs; on disk only the plan.
    expect(providers.status('tool')?.account?.label).toBe('ana.lopez@example.com');
    const written = JSON.parse(readFileSync(cacheFile, 'utf8'));
    expect(written[0].account).toEqual({ label: null, plan: 'Plus' });

    // As a build before wrote it, with a copy a cut write left beside it.
    const old = [
      {
        ...written[0],
        reason: 'Signed in as ana.lopez@example.com, on tool@1.2.3',
        account: { label: 'ana.lopez@example.com', plan: 'Plus' },
      },
    ];
    writeFileSync(cacheFile, JSON.stringify(old));
    writeFileSync(`${cacheFile}.tmp`, JSON.stringify(old));
    const next = registry({ tool: new HeldDriver('tool', 'Tool') }, { cacheFile });
    await next.providers.load();
    // Gone as the app opens, before any tool is looked at.
    expect(readFileSync(cacheFile, 'utf8')).not.toContain('ana.lopez@');
    expect(readFileSync(cacheFile, 'utf8')).toContain('tool@1.2.3');
    expect(existsSync(`${cacheFile}.tmp`)).toBe(false);
    expect(next.providers.status('tool')).toMatchObject({
      state: 'ready',
      account: { label: null, plan: 'Plus' },
    });
  });

  it('never keeps a failure for the next start', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'providers-'));
    folders.push(folder);
    const cacheFile = join(folder, 'providers.json');
    const driver = new HeldDriver('tool', 'Tool');
    const first = registry({ tool: driver }, { cacheFile });
    await first.providers.load();
    const looking = first.providers.probe();
    await tick();
    driver.asks[0]?.fail(new Error('exit code 1'));
    await looking;
    expect(first.providers.status('tool')?.state).toBe('error');

    const second = registry({ tool: new HeldDriver('tool', 'Tool') }, { cacheFile });
    await second.providers.load();
    expect(second.providers.status('tool')?.state).toBe('checking');
  });

  it('tries a failed look again quietly, keeping what was known meanwhile', async () => {
    const driver = new HeldDriver('tool', 'Tool');
    const { providers, changes } = registry({ tool: driver }, { retryDelaysMs: [5] });
    await providers.load();
    const looking = providers.probe();
    await tick();
    driver.asks[0]?.fail(new Error('timed out on a busy machine'));
    await looking;
    // Not shown as a failure: it is still being looked at, and nothing was announced.
    expect(providers.status('tool')?.state).toBe('checking');
    expect(changes).toHaveLength(0);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(driver.asks).toHaveLength(2);
    driver.asks[1]?.answer();
    await tick();
    expect(providers.status('tool')?.state).toBe('ready');
    expect(stateOf(changes.at(-1), 'tool')).toBe('ready');
  });

  it('shows the failure once the tries are spent', async () => {
    const driver = new HeldDriver('tool', 'Tool');
    const { providers } = registry({ tool: driver }, { retryDelaysMs: [5] });
    await providers.load();
    const looking = providers.probe();
    await tick();
    driver.asks[0]?.fail(new Error('broken'));
    await looking;
    await new Promise((resolve) => setTimeout(resolve, 20));
    driver.asks[1]?.fail(new Error('still broken'));
    await tick();
    expect(providers.status('tool')).toMatchObject({ state: 'error' });
  });

  it('tries nothing again after dispose', async () => {
    const driver = new HeldDriver('tool', 'Tool');
    const { providers } = registry({ tool: driver }, { retryDelaysMs: [5] });
    await providers.load();
    const looking = providers.probe();
    await tick();
    driver.asks[0]?.fail(new Error('slow'));
    await looking;
    await providers.dispose();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(driver.asks).toHaveLength(1);
  });
});
