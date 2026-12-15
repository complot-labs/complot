/**
 * Antigravity's plan usage, read with its own `agy usage --json` (1.5.22 and
 * later): never a turn, never its stored sign-in. The answer of an eligible
 * account could not be recorded on this computer (its account is "not
 * eligible"): `usage.hand-written.json` is written by hand from the maker's
 * pages and the installed program, and says so.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planWindowName } from '../../../../shared/wording.ts';
import type { DriverContext } from '../../driver.ts';
import type { CommandResult, CommandRunner, ProcessSpec } from '../acp/process.ts';
import { AgyDriver } from './index.ts';
import { agyWindows } from './limits.ts';
import { agyStrings } from './strings.ts';

const here = (name: string) => join(import.meta.dirname, 'fixtures', name);
const HELP_OLD = readFileSync(here('help.txt'), 'utf8');
const HELP = readFileSync(here('help-1.5.30.txt'), 'utf8');
const ANSWER = readFileSync(here('usage.hand-written.json'), 'utf8');
const NOT_ELIGIBLE = [
  'Error: Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.',
  '',
  'Please verify your account in your browser to continue:',
  'https://accounts.example.test/continue?plt=SECRET-LOOKING-VALUE',
].join('\n');

const NOW = Date.parse('2026-12-14T23:00:00Z');
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function setup(options: { help?: string; usage?: () => Partial<CommandResult> } = {}) {
  const asked: ProcessSpec[] = [];
  const run: CommandRunner = async (spec) => {
    asked.push(spec);
    const base = { code: 0, stdout: '', stderr: '', timedOut: false };
    if (spec.args[0] === '--version') return { ...base, stdout: '1.5.30\n' };
    if (spec.args[0] === '--help') return { ...base, stdout: options.help ?? HELP };
    if (spec.args[0] === 'usage') return { ...base, ...(options.usage?.() ?? { stdout: ANSWER }) };
    return base;
  };
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-agy-usage-test-'));
  const context: DriverContext = {
    cacheDir,
    executableOverride: null,
    language: 'en',
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  };
  const driver = new AgyDriver(context, {
    run,
    start: () => {
      throw new Error('no process is started to read usage');
    },
    candidates: () => [process.execPath],
    now: () => NOW,
  });
  cleanup.push(async () => {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  });
  const usageRuns = () => asked.filter((spec) => spec.args[0] === 'usage');
  return { driver, usageRuns };
}

describe('antigravity usage, from its own usage command', () => {
  it('names each model group’s windows, and leaves out what has no share of a limit', () => {
    const windows = agyWindows(JSON.parse(ANSWER));
    expect(
      windows?.map((w) => [w.id, w.label, w.usedPercent, w.resetsAt, w.durationMs ?? null]),
    ).toEqual([
      [
        'gemini-pro-weekly',
        'Weekly Gemini Pro',
        38,
        Date.parse('2026-12-21T08:00:00Z'),
        7 * 86_400_000,
      ],
      ['gemini-pro-5h', '5h Gemini Pro', 9.6, Date.parse('2026-12-15T02:10:00Z'), 5 * 3_600_000],
      [
        'gemini-flash-weekly',
        'Weekly Gemini Flash',
        0,
        Date.parse('2026-12-21T08:00:00Z'),
        7 * 86_400_000,
      ],
      // A counted bucket (40 left of no ceiling it says), a disabled one and one with no data: none.
      [
        'claude-and-gpt-models-5h',
        '5h Claude and GPT models',
        100,
        Date.parse('2026-12-15T01:00:00Z'),
        5 * 3_600_000,
      ],
    ]);
    // Read by the app's one namer: the span from the window, the group as what it limits.
    const [weekly, fiveHour] = windows ?? [];
    expect(weekly && planWindowName(weekly)).toMatchObject({
      span: { unit: 'weekly' },
      scope: 'Gemini Pro',
    });
    expect(fiveHour && planWindowName(fiveHour)).toMatchObject({
      span: { unit: 'hour', count: 5 },
      scope: 'Gemini Pro',
    });
  });

  it('reads the groups however the command wraps them, and nothing from an answer with none', () => {
    const groups = [
      { display_name: 'Gemini Pro', buckets: [{ window: 'WEEKLY', remaining_fraction: 0.5 }] },
    ];
    expect(agyWindows({ groups })?.[0]?.usedPercent).toBe(50);
    expect(agyWindows({ data: { groups } })?.[0]?.label).toBe('Weekly Gemini Pro');
    const words = agyWindows({
      groups: [
        { display_name: 'Gemini Pro', buckets: [{ window: 'five_hour', remaining_fraction: 1 }] },
      ],
    });
    expect(words?.[0]?.label).toBe('Five hour Gemini Pro');
    expect(agyWindows({ command: { data: { groups: [] } } })).toEqual([]);
    expect(agyWindows({ text: 'no groups' })).toBeNull();
    expect(agyWindows(null)).toBeNull();
  });

  it('reports usage from the version whose help lists the command, and says why before it', async () => {
    const { driver } = setup();
    const probe = await driver.probe();
    expect(probe.capabilities).toContain('limits');
    expect(probe.missing.limits).toBeUndefined();
    const old = setup({ help: HELP_OLD }).driver;
    const before = await old.probe();
    expect(before.capabilities).not.toContain('limits');
    expect(before.missing.limits).toBe(agyStrings.en.limitsOldVersion);
  });

  it('asks the command with its updater off, and gives the windows it read', async () => {
    const { driver, usageRuns } = setup();
    await driver.probe();
    const limits = await driver.limits();
    expect(limits).toMatchObject({ providerId: 'antigravity', unavailable: null, updatedAt: NOW });
    expect(limits?.windows).toHaveLength(4);
    expect(limits?.state).toBe('reached');
    expect(usageRuns()[0]?.args).toEqual(['usage', '--json']);
    expect(usageRuns()[0]?.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true');
  });

  it('an account it calls not eligible has no figure, and is not asked again until a new check', async () => {
    const { driver, usageRuns } = setup({
      usage: () => ({ code: 1, stdout: '', stderr: NOT_ELIGIBLE }),
    });
    await driver.probe();
    const limits = await driver.limits();
    expect(limits).toMatchObject({ windows: [], unavailable: agyStrings.en.limitsNotEligible });
    expect(JSON.stringify(limits)).not.toContain('SECRET');
    await driver.limits();
    expect(usageRuns()).toHaveLength(1);
    await driver.probe();
    await driver.limits();
    expect(usageRuns()).toHaveLength(2);
  });

  it('an API key sign-in has no account quota, as the command says by its exit code', async () => {
    const { driver } = setup({
      usage: () => ({ code: 2, stdout: '', stderr: 'usage is not available' }),
    });
    await driver.probe();
    expect((await driver.limits())?.unavailable).toBe(agyStrings.en.limitsApiKey);
  });

  it('any other failure is a failed read, said without the tool’s addresses', async () => {
    const { driver } = setup({
      usage: () => ({
        code: 1,
        stdout: '',
        stderr: 'Error: quota service unavailable\nhttps://example.test/x?token=abc',
      }),
    });
    await driver.probe();
    const failed = await driver.limits().then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(failed).toBe('quota service unavailable');
    const slow = setup({ usage: () => ({ code: null, timedOut: true }) }).driver;
    await slow.probe();
    await expect(slow.limits()).rejects.toThrow(agyStrings.en.limitsTimedOut);
  });
});
