import { describe, expect, it } from 'vitest';
import type { CheckResult } from '../../shared/checks';
import { checksMessageStrings, readChecksMessage } from '../../shared/checks-message/message';
import { failureMessage, fitLines, readableLines } from './message';

const en = checksMessageStrings.en;
const ESC = String.fromCharCode(27);

function result(patch: Partial<CheckResult> & Pick<CheckResult, 'id' | 'command'>): CheckResult {
  return {
    name: patch.id,
    kind: 'types',
    tests: false,
    status: 'failed',
    ms: 1200,
    exitCode: 2,
    reused: false,
    ...patch,
  };
}

const TSC = [
  '',
  '> shop@1.0.0 typecheck C:\\work\\shop',
  '> tsc --noEmit',
  '',
  `src/cart.ts(12,7): error TS2322: Type ${ESC}[31m'string'${ESC}[39m is not assignable to type 'number'.`,
  "src/cart.ts(30,3): error TS2304: Cannot find name 'total'.",
  ' ELIFECYCLE  Command failed with exit code 2.',
  '',
].join('\r\n');

describe('readableLines', () => {
  it("drops colours and the package manager's own lines", () => {
    expect(readableLines(TSC)).toEqual([
      "src/cart.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/cart.ts(30,3): error TS2304: Cannot find name 'total'.",
    ]);
  });

  it('starts just before the first error, so a long run of passing lines goes', () => {
    const lines = [
      ...Array.from({ length: 40 }, (_, index) => ` ✓ src/part${index}.test.ts (3 tests)`),
      ' FAIL  src/cart.test.ts > adds',
      'AssertionError: expected 3 to be 4',
    ].join('\n');
    expect(readableLines(lines)).toEqual([
      ' ✓ src/part39.test.ts (3 tests)',
      ' FAIL  src/cart.test.ts > adds',
      'AssertionError: expected 3 to be 4',
    ]);
  });
});

describe('fitLines', () => {
  it('keeps whole lines and says how many were left', () => {
    expect(fitLines(['aaaa', 'bbbb', 'cccc'], 10, en)).toBe('aaaa\nbbbb\n… 1 more line');
    expect(fitLines(['x'.repeat(50)], 10, en)).toBe(`${'x'.repeat(8)}…`);
  });
});

describe('failureMessage', () => {
  it('is null when nothing failed', () => {
    const passed = result({ id: 'script:lint', command: 'pnpm run lint', status: 'passed' });
    expect(failureMessage([{ result: passed, output: 'ok', limitMs: 1 }], en)).toBeNull();
  });

  it('names each command that failed with its first errors', () => {
    const message = failureMessage(
      [
        {
          result: result({ id: 'script:typecheck', command: 'pnpm run typecheck' }),
          output: TSC,
          limitMs: 300_000,
        },
        {
          result: result({ id: 'script:lint', command: 'pnpm run lint', status: 'passed' }),
          output: 'fine',
          limitMs: 300_000,
        },
        {
          result: result({
            id: 'script:test',
            command: 'pnpm run test',
            status: 'slow',
            exitCode: null,
            tests: true,
          }),
          output: 'RUN v2\n',
          limitMs: 600_000,
        },
      ],
      en,
    );
    expect(message).toBe(
      [
        '2 checks of the project fail after the last changes. Fix them without running them again: the app runs them when your turn ends.',
        '',
        'script:typecheck: `pnpm run typecheck` failed (exit code 2):',
        '```',
        "src/cart.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
        "src/cart.ts(30,3): error TS2304: Cannot find name 'total'.",
        '```',
        '',
        'script:test: `pnpm run test` did not finish in 10 min and was stopped. What it printed:',
        '```',
        'RUN v2',
        '```',
      ].join('\n'),
    );
    expect(message).not.toContain(ESC);
    expect(message).not.toContain('fine');
    expect(readChecksMessage(message ?? '')).toEqual([
      {
        name: 'script:typecheck',
        command: 'pnpm run typecheck',
        exitCode: 2,
        slowMinutes: null,
        output: [
          "src/cart.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
          "src/cart.ts(30,3): error TS2304: Cannot find name 'total'.",
        ].join('\n'),
      },
      {
        name: 'script:test',
        command: 'pnpm run test',
        exitCode: null,
        slowMinutes: 10,
        output: 'RUN v2',
      },
    ]);
  });

  it('does not tell the tool to run the check again', () => {
    for (const words of [checksMessageStrings.en, checksMessageStrings.es]) {
      const message = failureMessage(
        [{ result: result({ id: 'a', command: 'npm run lint' }), output: 'x', limitMs: 1 }],
        words,
      );
      expect(message).not.toMatch(/again to be sure|para confirmar/);
    }
  });

  it('keeps a flood within the budget, the first errors first', () => {
    const flood = Array.from(
      { length: 5000 },
      (_, index) => `src/f${index}.ts(1,1): error TS1005: ';' expected.`,
    ).join('\n');
    const message = failureMessage(
      [
        { result: result({ id: 'a', command: 'npm run typecheck' }), output: flood, limitMs: 1 },
        {
          result: result({ id: 'b', command: 'npm run lint', kind: 'lint' }),
          output: flood,
          limitMs: 1,
        },
      ],
      en,
    );
    expect(message).not.toBeNull();
    expect(message?.length ?? 0).toBeLessThanOrEqual(6100);
    expect(message).toContain('src/f0.ts(1,1)');
    expect(message).toMatch(/… \d+ more lines/);
    // The second command still has its share.
    expect(message?.split('`npm run lint` failed')[1]).toContain('src/f0.ts(1,1)');
    expect(readChecksMessage(message ?? '')?.length).toBe(2);
  });

  it('is written in Spanish when the app is, and read back in any language', () => {
    const message = failureMessage(
      [{ result: result({ id: 'lint', command: 'npm run lint' }), output: '', limitMs: 1 }],
      checksMessageStrings.es,
    );
    expect(message).toContain('Una verificación del proyecto falla');
    expect(message).toContain('No mostró nada');
    expect(readChecksMessage(message ?? '')).toEqual([
      { name: 'lint', command: 'npm run lint', exitCode: 2, slowMinutes: null, output: '' },
    ]);
  });
});
