import { describe, expect, it } from 'vitest';
import { type RunGroup, type RunResult, runsToDiscard, unionOfFiles } from './code-groups';
import type { DiffFile } from './git';

const file = (path: string, added: number, removed = 0): DiffFile => ({
  path,
  oldPath: null,
  status: 'modified',
  added,
  removed,
  binary: false,
});

const result = (runId: string, files: DiffFile[]): RunResult => ({
  runId,
  threadId: runId,
  totals: { files: files.length, added: 0, removed: 0 },
  files,
  workedMs: 0,
  runningSince: null,
  answer: null,
  unreadable: false,
});

describe('the compare list', () => {
  it('is the union of every run’s files, each with the runs that touched it', () => {
    const union = unionOfFiles([
      result('a', [file('src/b.ts', 3), file('src/a.ts', 1, 2)]),
      result('b', [file('src/b.ts', 5)]),
      result('c', []),
    ]);
    expect(union.map((entry) => entry.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(Object.keys(union[0]?.byRun ?? {})).toEqual(['a']);
    expect(Object.keys(union[1]?.byRun ?? {}).sort()).toEqual(['a', 'b']);
    expect(union[1]?.byRun.b?.added).toBe(5);
  });

  it('is empty when no run changed anything', () => {
    expect(unionOfFiles([result('a', []), result('b', [])])).toEqual([]);
  });
});

describe('keeping runs', () => {
  const group: RunGroup = {
    id: 'g',
    projectId: 'p',
    title: 'T',
    baseCommit: 'c',
    baseRef: 'origin/main',
    createdAt: 0,
    settledAt: null,
    runs: [
      { id: 'a', threadId: 'a', providerId: 'claude', model: null, failure: null, kept: false },
      { id: 'b', threadId: 'b', providerId: 'codex', model: null, failure: null, kept: false },
      {
        id: 'c',
        threadId: null,
        providerId: 'grok',
        model: null,
        failure: { code: 'notReady', message: '' },
        kept: false,
      },
      { id: 'd', threadId: 'd', providerId: 'claude', model: null, failure: null, kept: false },
    ],
  };

  it('archives every started run that is not kept, and only those', () => {
    expect(runsToDiscard(group, new Set(['a'])).map((run) => run.id)).toEqual(['b', 'd']);
    expect(runsToDiscard(group, new Set(['a', 'd'])).map((run) => run.id)).toEqual(['b']);
  });
});
