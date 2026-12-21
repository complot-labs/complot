import { describe, expect, it } from 'vitest';
import type { CheckResult, CheckStatus, TurnChecks } from '../../../../shared/checks';
import { checksLine } from './model';

const result = (id: string, status: CheckStatus): CheckResult => ({
  id,
  name: id,
  command: `pnpm run ${id}`,
  kind: 'types',
  tests: false,
  status,
  ms: 100,
  exitCode: status === 'failed' ? 1 : 0,
  reused: false,
});

const turn = (patch: Partial<TurnChecks>): TurnChecks => ({
  threadId: 't',
  turnId: 'u',
  state: 'done',
  results: [],
  testsLeft: 0,
  startedAt: 1,
  endedAt: 2,
  sentAt: null,
  ...patch,
});

describe('checksLine', () => {
  it('says nothing for a turn without checks, or one whose checks were stopped', () => {
    expect(checksLine(null, true)).toEqual({ kind: 'none' });
    expect(checksLine(turn({ state: 'stopped', results: [result('a', 'stopped')] }), true)).toEqual(
      {
        kind: 'none',
      },
    );
  });

  it('says it runs, passed, or how many failed', () => {
    expect(
      checksLine(turn({ state: 'running', results: [result('a', 'running')] }), true).kind,
    ).toBe('running');
    expect(
      checksLine(turn({ results: [result('a', 'passed'), result('b', 'passed')] }), false),
    ).toEqual({
      kind: 'passed',
    });
    expect(
      checksLine(
        turn({ results: [result('a', 'failed'), result('b', 'slow'), result('c', 'passed')] }),
        false,
      ),
    ).toEqual({ kind: 'failed', count: 2, sent: false });
    expect(checksLine(turn({ results: [result('a', 'slow')], sentAt: 5 }), false)).toEqual({
      kind: 'slow',
      count: 1,
      sent: true,
    });
  });

  it('offers tests only on the latest turn when nothing ran by itself', () => {
    expect(checksLine(turn({ testsLeft: 2 }), true)).toEqual({ kind: 'tests' });
    expect(checksLine(turn({ testsLeft: 2 }), false)).toEqual({ kind: 'none' });
  });
});
