import { describe, expect, it, vi } from 'vitest';
import type { Item, ItemOp, ToolCall } from '../../../../shared/sessions';

// The window's own plumbing does not exist in a test.
vi.mock('../../../lib/host', () => ({ host: { call: vi.fn(), on: () => () => undefined } }));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));

const { editedPlace, firstChangedLine, followTargets } = await import('./follow');

const NOW = 1_000_000;

const PATCH = [
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -10,7 +12,8 @@ export function start() {',
  ' const a = 1;',
  ' const b = 2;',
  '-const c = 3;',
  '+const c = 4;',
  '+const d = 5;',
  ' return a + b;',
].join('\n');

function edit(
  id: string,
  path: string,
  more: Partial<ToolCall> = {},
  patch: string | null = null,
): Item {
  return {
    id,
    seq: 1,
    turnId: 'turn',
    at: NOW,
    kind: 'tool',
    tool: {
      name: 'edit',
      category: 'edit',
      title: path,
      status: 'running',
      detail: { type: 'edit', path, added: 1, removed: 0, patch },
      startedAt: NOW,
      endedAt: null,
      parentItemId: null,
      ...more,
    },
  };
}

const done = { status: 'done', endedAt: NOW - 500 } as const;

describe('following the agent', () => {
  it('reads from a patch the first line that changes', () => {
    // The hunk starts at line 12 of the new file, after two lines that did not change.
    expect(firstChangedLine(PATCH)).toBe(14);
    expect(firstChangedLine('@@ -0,0 +1,3 @@\n+a\n+b\n+c')).toBe(1);
    expect(firstChangedLine('@@ -3 +3 @@\n-x\n+y')).toBe(3);
    expect(firstChangedLine('no hunks here')).toBeNull();
    expect(firstChangedLine(null)).toBeNull();
  });

  it('follows an edit when there is something to show', () => {
    // Done a moment ago: the file, and the place when the patch says it.
    expect(editedPlace(edit('a', 'src/app.ts', done), NOW)).toEqual({
      path: 'src/app.ts',
      line: null,
    });
    expect(editedPlace(edit('a', 'src/app.ts', done, PATCH), NOW)).toEqual({
      path: 'src/app.ts',
      line: 14,
    });
    // Still running, but what it will change is known (it waits to be allowed).
    expect(editedPlace(edit('a', 'src/app.ts', {}, PATCH), NOW)).toEqual({
      path: 'src/app.ts',
      line: 14,
    });
    // Still running and nothing known yet: wait for it.
    expect(editedPlace(edit('a', 'src/app.ts'), NOW)).toBeNull();
    // An edit that was refused or failed changed nothing worth showing.
    expect(editedPlace(edit('a', 'src/app.ts', { status: 'denied' }, PATCH), NOW)).toBeNull();
    expect(editedPlace(edit('a', 'src/app.ts', { status: 'failed' }, PATCH), NOW)).toBeNull();
    // History coming back (a thread being loaded) is not the agent at work.
    expect(
      editedPlace(edit('a', 'src/app.ts', { status: 'done', endedAt: NOW - 60_000 }), NOW),
    ).toBeNull();
    // Other tools, and text, are not edits.
    expect(
      editedPlace(
        edit('a', 'x', { ...done, category: 'read', detail: { type: 'read', path: 'src/app.ts' } }),
        NOW,
      ),
    ).toBeNull();
    const text: Item = {
      id: 't',
      seq: 2,
      turnId: 'turn',
      at: NOW,
      kind: 'text',
      text: 'hi',
      streaming: false,
    };
    expect(editedPlace(text, NOW)).toBeNull();
  });

  it('moves the viewer once per edit, however many times the edit is reported', () => {
    const seen = new Set<string>();
    const started: ItemOp[] = [
      { op: 'add', item: edit('a', 'src/app.ts') },
      { op: 'append', id: 'text', text: 'working' },
      { op: 'add', item: edit('b', 'src/util.ts', {}, PATCH) },
    ];
    // "a" has nothing to show yet; "b" does.
    expect(followTargets(started, seen, NOW)).toEqual([{ path: 'src/util.ts', line: 14 }]);
    const finished: ItemOp[] = [
      { op: 'replace', item: edit('a', 'src/app.ts', done) },
      { op: 'replace', item: edit('b', 'src/util.ts', done, PATCH) },
    ];
    // "a" is followed now that it is done; "b" is not followed twice.
    expect(followTargets(finished, seen, NOW)).toEqual([{ path: 'src/app.ts', line: null }]);
    expect(followTargets(finished, seen, NOW)).toEqual([]);
    // A later edit of the same file is another change.
    expect(followTargets([{ op: 'add', item: edit('c', 'src/app.ts', done) }], seen, NOW)).toEqual([
      { path: 'src/app.ts', line: null },
    ]);
  });
});
