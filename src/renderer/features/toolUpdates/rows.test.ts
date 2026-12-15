import { describe, expect, it } from 'vitest';
import type { ToolUpdate, ToolUpdatesState } from '../../../shared/toolUpdates';
import { askedAgain, closeKey, doneKey, offered, rowsOf } from './rows';

function tool(providerId: string, extra: Partial<ToolUpdate> = {}): ToolUpdate {
  return {
    providerId,
    name: `${providerId[0]?.toUpperCase()}${providerId.slice(1)}`,
    installed: '2.3.2',
    latest: '2.4.5',
    available: true,
    updatable: true,
    command: null,
    phase: null,
    hold: null,
    after: null,
    progress: null,
    updatedTo: null,
    failure: null,
    error: null,
    putBack: null,
    said: null,
    ...extra,
  };
}

function state(tools: ToolUpdate[], enabled = true): ToolUpdatesState {
  return { enabled, checking: false, checkedAt: 0, tools };
}

const none = new Set<string>();

describe('a row', () => {
  it('offers an update the app can run, with both versions', () => {
    const rows = rowsOf(state([tool('atlas')]), none, none);
    expect(rows).toEqual([
      {
        providerId: 'atlas',
        name: 'Atlas',
        installed: '2.3.2',
        latest: '2.4.5',
        state: { kind: 'offer' },
      },
    ]);
    expect(offered(rows)).toHaveLength(1);
  });

  it('is not drawn for a tool with nothing newer, or one the app does not update', () => {
    const rows = rowsOf(
      state([
        tool('atlas', { available: false, latest: '2.3.2' }),
        tool('borealis', { updatable: false }),
        tool('cirrus', { latest: null, available: false, error: 'no answer' }),
      ]),
      none,
      none,
    );
    expect(rows).toEqual([]);
  });

  it('says each state of an update in the same store as the card', () => {
    const rows = rowsOf(
      state([
        tool('atlas', { phase: 'waiting', hold: { threads: ['Plan'], agents: [] } }),
        tool('borealis', { phase: 'queued', after: 'cirrus' }),
        tool('cirrus', { phase: 'running' }),
        tool('dune', { phase: 'running', progress: 37 }),
        tool('ember', { phase: 'done', updatedTo: '2.4.5' }),
        tool('fjord', { phase: 'failed', failure: { kind: 'network', code: 1 } }),
      ]),
      none,
      none,
    );
    expect(rows.map((row) => row.state)).toEqual([
      { kind: 'waiting', hold: { threads: ['Plan'], agents: [] } },
      { kind: 'queued', after: 'Cirrus' },
      { kind: 'running', progress: null },
      { kind: 'running', progress: 37 },
      { kind: 'done', version: '2.4.5' },
      { kind: 'failed', failure: { kind: 'network', code: 1 } },
    ]);
    // Only an update not asked for yet is offered: "Update all" runs those, the notice counts them.
    expect(offered(rows)).toEqual([]);
  });

  it('leaves once it said "Up to date", and only that update', () => {
    const done = tool('atlas', { phase: 'done', updatedTo: '2.4.5' });
    expect(rowsOf(state([done]), none, new Set([doneKey(done)]))).toEqual([]);
    // A later update of the same tool is a row again.
    const later = tool('atlas', { phase: 'done', updatedTo: '2.5.0' });
    expect(rowsOf(state([later]), none, new Set([doneKey(done)]))).toHaveLength(1);
  });

  it('says "Up to date" again for a new update of the same tool to the same version', () => {
    const done = tool('atlas', { phase: 'done', updatedTo: '2.4.5' });
    const other = tool('borealis', { phase: 'done', updatedTo: '2.4.5' });
    const gone = new Set([doneKey(done), doneKey(other)]);
    // Atlas is asked again (it was put back to the older version): only its memory goes.
    const now = askedAgain(gone, 'atlas');
    expect([...now]).toEqual([doneKey(other)]);
    expect(rowsOf(state([done, other]), none, now).map((row) => row.providerId)).toEqual(['atlas']);
  });

  it('with the switch off, only an update already asked for keeps its row', () => {
    const rows = rowsOf(
      state([tool('atlas'), tool('borealis', { phase: 'running', progress: 12 })], false),
      none,
      none,
    );
    expect(rows.map((row) => row.providerId)).toEqual(['borealis']);
  });
});

describe('every start', () => {
  it('shows each update; the close glyph puts it away until the next start', () => {
    const tools = [tool('atlas'), tool('borealis')];
    // This start: the person closes Atlas's row; Borealis stays.
    const closed = new Set([closeKey(tools[0] as ToolUpdate)]);
    expect(rowsOf(state(tools), closed, none).map((row) => row.providerId)).toEqual(['borealis']);
    // A failed update closed in its row stays away too (Accounts keeps it).
    const failed = tool('borealis', { phase: 'failed', failure: { kind: 'network', code: 1 } });
    const both = new Set([...closed, closeKey(failed)]);
    expect(rowsOf(state([tools[0] as ToolUpdate, failed]), both, none)).toEqual([]);
    // The next start remembers nothing: both are shown again.
    expect(rowsOf(state(tools), new Set(), new Set()).map((row) => row.providerId)).toEqual([
      'atlas',
      'borealis',
    ]);
  });

  it('a newer version than the one put away is shown again in the same start', () => {
    const closed = new Set([closeKey(tool('atlas'))]);
    expect(rowsOf(state([tool('atlas', { latest: '2.5.0' })]), closed, none)).toHaveLength(1);
  });
});

describe('a newer version of another major', () => {
  it('is offered as Update on its row, like any other, and counted for Update all', () => {
    const rows = rowsOf(
      state([tool('atlas', { installed: '1.19.6', latest: '2.5.1' })]),
      none,
      none,
    );
    expect(rows).toEqual([
      {
        providerId: 'atlas',
        name: 'Atlas',
        installed: '1.19.6',
        latest: '2.5.1',
        state: { kind: 'offer' },
      },
    ]);
    expect(offered(rows)).toHaveLength(1);
  });
});
