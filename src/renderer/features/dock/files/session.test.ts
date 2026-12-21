import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileChange } from '../../../../shared/git';
import {
  type FilesSession,
  type FilesView,
  resetSessions,
  sessionFor,
  setFilesSource,
} from './session';
import { changeOf, type Disk, listingOf, ROOT } from './testing';
import { indexOfKey, rowsOf } from './tree';

const disk: Disk = {
  'C:\\repo': ['src/', 'Docs/', 'node_modules/', 'README.md'],
  'C:\\repo\\src': ['util/', 'app.ts'],
  'C:\\repo\\src\\util': ['math.ts'],
  'C:\\repo\\Docs': ['notes.md'],
  'C:\\repo\\node_modules': ['left-pad/'],
  'C:\\repo\\node_modules\\left-pad': ['index.js'],
};

/** A stand-in for the host: it lists a disk that exists only here and counts what it was asked. */
function standIn(start: Disk = disk) {
  const state = {
    disk: start,
    listed: [] as string[],
    /** Listings under way, and the most there were at once. */
    busy: 0,
    peak: 0,
    statuses: 0,
    files: [] as FileChange[],
  };
  setFilesSource({
    list: async (path) => {
      state.listed.push(path);
      state.peak = Math.max(state.peak, ++state.busy);
      try {
        // The answer is never there at once: listings that were asked together overlap.
        await Promise.resolve();
        return listingOf(state.disk, path);
      } finally {
        state.busy--;
      }
    },
    status: async () => {
      state.statuses++;
      return { root: ROOT, files: state.files };
    },
  });
  return state;
}

/** Resolves when the session's view is as asked: it listens, it does not wait for time. */
function until(session: FilesSession, done: (view: FilesView) => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (done(session.view)) {
      resolve();
      return;
    }
    const off = session.store.subscribe(() => {
      if (!done(session.view)) return;
      off();
      resolve();
    });
  });
}

const has =
  (...keys: string[]) =>
  (view: FilesView): boolean =>
    keys.every((key) => view.tree.folders.has(key));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  resetSessions();
  setFilesSource(null);
  vi.useRealTimers();
});

describe('the session of a Files tab', () => {
  it('lists the root, then one level for each folder the person opens', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, undefined);
    expect(source.listed).toEqual([]);
    session.refresh();
    await until(session, has(''));
    expect(source.listed).toEqual([ROOT]);

    session.toggle('src');
    await until(session, has('src'));
    expect(source.listed).toEqual([ROOT, 'C:\\repo\\src']);

    // Closing and opening again shows what is known; nothing is asked twice.
    session.toggle('src');
    session.toggle('src');
    session.select('src/app.ts');
    expect(session.view.active).toBe('src/app.ts');
    expect(source.listed).toHaveLength(2);
  });

  it('brings back the folders that were open, each listed once, never a heavy one', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, [
      'src',
      'src/util',
      'docs',
      'node_modules',
    ]);
    session.refresh();
    await until(session, has('', 'src', 'src/util', 'docs'));
    expect([...source.listed].sort()).toEqual([
      ROOT,
      'C:\\repo\\Docs',
      'C:\\repo\\src',
      'C:\\repo\\src\\util',
    ]);
    expect(session.view.tree.open.has('node_modules')).toBe(false);
  });

  it('asks the host for a few folders at a time, however many are open', async () => {
    const names = Array.from({ length: 12 }, (_, index) => `pkg-${index}`);
    const wide: Record<string, string[]> = { [ROOT]: names.map((name) => `${name}/`) };
    for (const name of names) wide[`${ROOT}\\${name}`] = ['index.ts'];
    const source = standIn(wide);
    const session = sessionFor('t1\nfiles', ROOT, false, names);
    session.refresh();
    await until(session, has(...names));
    expect(source.listed).toHaveLength(13);
    expect(source.peak).toBe(3);

    // Coming back to the tab reads all of it again, still a few at a time.
    source.peak = 0;
    source.listed.length = 0;
    source.disk = { ...wide, [`${ROOT}\\pkg-11`]: ['index.ts', 'late.ts'] };
    session.refresh();
    await until(session, (view) => indexOfKey(rowsOf(view.tree), 'pkg-11/late.ts') >= 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(source.listed).toHaveLength(13);
    expect(source.peak).toBe(3);
  });

  it('lists a changed folder again after a short wait: a burst is one listing', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, ['src']);
    session.refresh();
    await until(session, has('', 'src'));
    source.listed.length = 0;

    source.disk = { ...disk, 'C:\\repo\\src': ['util/', 'app.ts', 'new.ts'] };
    session.changed({ paths: ['src/new.ts'], overflow: false });
    session.changed({ paths: ['src/new.ts', 'src/app.ts'], overflow: false });
    expect(source.listed).toEqual([]);
    vi.advanceTimersByTime(249);
    expect(source.listed).toEqual([]);
    vi.advanceTimersByTime(1);
    await until(session, (view) => indexOfKey(rowsOf(view.tree), 'src/new.ts') >= 0);
    expect(source.listed).toEqual(['C:\\repo\\src']);
  });

  it('asks once more when a folder changes while its listing is on its way', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, undefined);
    session.refresh();
    session.reload(['']);
    await until(session, has(''));
    // The first answer may be older than the change: it is dropped for the second.
    expect(source.listed).toEqual([ROOT, ROOT]);
  });

  it('forgets a hidden folder that changed and asks for it when it shows again', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, ['src', 'src/util']);
    session.refresh();
    await until(session, has('', 'src', 'src/util'));
    source.listed.length = 0;

    session.close('src');
    session.changed({ paths: ['src/util/more.ts'], overflow: false });
    vi.advanceTimersByTime(1000);
    expect(session.view.tree.folders.has('src/util')).toBe(false);
    expect(source.listed).toEqual([]);

    session.open('src');
    await until(session, has('src/util'));
    expect(source.listed).toEqual(['C:\\repo\\src\\util']);
  });

  it('lists everything on show again when the tab is back, and leaves heavy folders alone', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, ['src']);
    session.refresh();
    await until(session, has('', 'src'));
    session.open('node_modules');
    await until(session, has('node_modules'));
    source.listed.length = 0;

    source.disk = { ...disk, 'C:\\repo': [...(disk['C:\\repo'] ?? []), 'LATER.md'] };
    const again = sessionFor('t1\nfiles', ROOT, false, ['whatever']);
    expect(again).toBe(session);
    again.refresh();
    await until(again, (view) => indexOfKey(rowsOf(view.tree), 'later.md') >= 0);
    expect([...source.listed].sort()).toEqual([ROOT, 'C:\\repo\\src']);
    expect(again.view.tree.open.has('node_modules')).toBe(true);
  });

  it('says why a folder could not be read, and reads it when asked again', async () => {
    const source = standIn({ 'C:\\repo': ['src/'] });
    const session = sessionFor('t1\nfiles', ROOT, false, ['src']);
    session.refresh();
    await until(session, has('', 'src'));
    expect(session.view.tree.folders.get('src')?.error).toBe('The folder does not exist');
    expect(source.listed).toEqual([ROOT, 'C:\\repo\\src']);

    source.disk = disk;
    session.reload(['src']);
    await until(session, (view) => view.tree.folders.get('src')?.error === null);
    expect(indexOfKey(rowsOf(session.view.tree), 'src/app.ts')).toBeGreaterThan(0);
  });

  it('comes back by itself when the root that could not be read is there again', async () => {
    const source = standIn({});
    const session = sessionFor('t1\nfiles', ROOT, false, undefined);
    session.refresh();
    await until(session, has(''));
    expect(session.view.tree.folders.get('')?.error).toBe('The folder does not exist');

    source.disk = disk;
    session.changed({ paths: [], overflow: true });
    vi.advanceTimersByTime(250);
    await until(session, (view) => view.tree.folders.get('')?.error === null);
    expect(rowsOf(session.view.tree)).toHaveLength(4);
  });

  it('shows a path: opens what is above it, selects it, and stops at a heavy folder', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, undefined);
    session.reveal('src/util/math.ts');
    await until(session, (view) => view.active === 'src/util/math.ts');
    expect(session.view.seek?.key).toBe('src/util/math.ts');
    expect(source.listed).toEqual([ROOT, 'C:\\repo\\src', 'C:\\repo\\src\\util']);

    const turn = session.view.seek?.turn;
    session.reveal('node_modules/left-pad/index.js');
    expect(session.view.active).toBe('node_modules');
    expect(session.view.seek?.turn).not.toBe(turn);
    expect(session.view.tree.open.has('node_modules')).toBe(false);
    expect(source.listed).toHaveLength(3);
  });

  it('opens a folder on request: the tree down to it, the folder itself, and it is selected', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, undefined);
    session.reveal('src/util', true);
    await until(session, (view) => view.active === 'src/util' && has('src/util')(view));
    expect(session.view.seek).toMatchObject({ key: 'src/util', opened: true });
    expect([...session.view.tree.open].sort()).toEqual(['src', 'src/util']);
    expect(source.listed).toEqual([ROOT, 'C:\\repo\\src', 'C:\\repo\\src\\util']);
    expect(indexOfKey(rowsOf(session.view.tree), 'src/util/math.ts')).toBeGreaterThan(0);

    // Shown without the request to open, a folder stays as it was.
    session.reveal('Docs');
    expect(session.view.active).toBe('docs');
    expect(session.view.seek?.opened).toBe(false);
    expect(session.view.tree.open.has('docs')).toBe(false);
  });

  it('keeps a renamed folder open under its new name', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, false, ['src', 'src/util']);
    session.refresh();
    await until(session, has('', 'src', 'src/util'));
    session.select('src');

    source.disk = {
      'C:\\repo': ['source/', 'README.md'],
      'C:\\repo\\source': ['util/', 'app.ts'],
      'C:\\repo\\source\\util': ['math.ts'],
    };
    session.renamed('src', 'source');
    session.reload(['']);
    await until(session, has('source', 'source/util'));
    expect(session.view.active).toBe('source');
    expect(indexOfKey(rowsOf(session.view.tree), 'source/util/math.ts')).toBeGreaterThan(0);
  });

  it('does nothing once it rests', async () => {
    const source = standIn();
    const session = sessionFor('t1\nfiles', ROOT, true, undefined);
    session.refresh();
    await until(session, has(''));
    await vi.advanceTimersByTimeAsync(0);
    source.listed.length = 0;
    source.statuses = 0;

    session.changed({ paths: ['README.md'], overflow: false });
    session.rest();
    vi.advanceTimersByTime(10_000);
    expect(source.listed).toEqual([]);
    expect(source.statuses).toBe(0);
  });
});

describe('git marks of a session', () => {
  async function ready(repository: boolean) {
    const source = standIn();
    source.files = [changeOf('src/app.ts', 'modified'), changeOf('NEW.md', 'untracked')];
    const session = sessionFor('t1\nfiles', ROOT, repository, undefined);
    session.refresh();
    await until(session, has(''));
    await vi.advanceTimersByTimeAsync(0);
    return { source, session };
  }

  it('asks git when the tab shows, and maps the answer onto the tree', async () => {
    const { source, session } = await ready(true);
    expect(source.statuses).toBe(1);
    expect(session.view.marks.files.get('src/app.ts')).toBe('modified');
    expect(session.view.marks.files.get('new.md')).toBe('untracked');
    expect(session.view.marks.folders.has('src')).toBe(true);
  });

  it('never asks git outside a repository', async () => {
    const { source, session } = await ready(false);
    session.changed({ paths: ['README.md'], overflow: false });
    vi.advanceTimersByTime(5000);
    expect(source.statuses).toBe(0);
    expect(session.view.marks.files.size).toBe(0);
  });

  it('asks again once the changes have been quiet for a moment', async () => {
    const { source, session } = await ready(true);
    source.statuses = 0;
    session.changed({ paths: ['README.md'], overflow: false });
    vi.advanceTimersByTime(499);
    session.changed({ paths: ['README.md'], overflow: false });
    vi.advanceTimersByTime(499);
    expect(source.statuses).toBe(0);
    vi.advanceTimersByTime(1);
    expect(source.statuses).toBe(1);
  });

  it('does not wait for ever while changes keep coming', async () => {
    const { source, session } = await ready(true);
    source.statuses = 0;
    for (let tick = 0; tick < 7; tick++) {
      session.changed({ paths: ['README.md'], overflow: false });
      vi.advanceTimersByTime(400);
      expect(source.statuses).toBe(0);
    }
    session.changed({ paths: ['README.md'], overflow: false });
    vi.advanceTimersByTime(200);
    expect(source.statuses).toBe(1);
  });

  it('takes a status that arrives by itself, and then does not ask', async () => {
    const { source, session } = await ready(true);
    source.statuses = 0;
    session.changed({ paths: ['src/app.ts'], overflow: false });
    session.heard({ root: 'C:\\', files: [changeOf('repo/src/util/math.ts', 'modified')] });
    // A status of some other repository is not ours.
    session.heard({ root: 'D:\\other', files: [changeOf('x.ts', 'modified')] });
    vi.advanceTimersByTime(5000);
    expect(source.statuses).toBe(0);
    expect([...session.view.marks.files.keys()]).toEqual(['src/util/math.ts']);
    expect([...session.view.marks.folders].sort()).toEqual(['src', 'src/util']);
  });
});

describe('the sessions kept', () => {
  it('gives a tab its tree back, and starts over when its folder changed', async () => {
    standIn();
    const first = sessionFor('t1\nfiles', ROOT, false, undefined);
    first.refresh();
    await until(first, has(''));
    first.scrollTop = 420;
    expect(sessionFor('t1\nfiles', 'c:/repo/', true, undefined)).toBe(first);
    expect(first.repository).toBe(true);
    expect(first.scrollTop).toBe(420);

    const moved = sessionFor('t1\nfiles', 'C:\\repo\\src', false, undefined);
    expect(moved).not.toBe(first);
    expect(moved.view.tree.folders.size).toBe(0);
    expect(sessionFor('t2\nfiles', ROOT, false, undefined)).not.toBe(first);
  });

  it('lets go of the trees of threads that are long gone', () => {
    standIn();
    const first = sessionFor('t0\nfiles', ROOT, false, undefined);
    for (let index = 1; index <= 8; index++) sessionFor(`t${index}\nfiles`, ROOT, false, undefined);
    expect(sessionFor('t0\nfiles', ROOT, false, undefined)).not.toBe(first);
    // A thread that was just used is kept.
    const recent = sessionFor('t8\nfiles', ROOT, false, undefined);
    for (let index = 20; index < 26; index++) {
      sessionFor(`t${index}\nfiles`, ROOT, false, undefined);
    }
    expect(sessionFor('t8\nfiles', ROOT, false, undefined)).toBe(recent);
  });
});
