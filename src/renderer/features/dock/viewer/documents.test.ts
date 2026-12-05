import { describe, expect, it, vi } from 'vitest';
import type { FileEntry, ReadResult } from '../../../../shared/files';
import { createDocuments, type DocumentIo, type Documents } from './documents';

// The window's own plumbing does not exist in a test: the disk is injected below.
vi.mock('../../../lib/host', () => ({ host: {} }));

const FILE = 'C:\\repo\\src\\app.ts';
const OTHER = 'C:\\repo\\README.md';

interface OnDisk {
  text?: string;
  /** Not text: the host says so instead of handing bytes over. */
  binary?: boolean;
  size?: number;
  mtime: number;
}

/** A disk in memory that behaves as the files domain does: atomic writes that refuse a stale `expectedMtime`. */
function disk(files: Record<string, OnDisk>) {
  const key = (path: string): string => path.toLowerCase();
  const store = new Map(Object.entries(files).map(([path, file]) => [key(path), file]));
  let clock = 1_000_000;
  const writes: { path: string; text: string; expectedMtime: number | undefined }[] = [];
  const reads: { path: string; force: boolean }[] = [];
  const fail = (code: string, message: string, data?: unknown): Error =>
    Object.assign(new Error(message), { code, data });
  const entryOf = (path: string, file: OnDisk): FileEntry => ({
    name: path.slice(path.lastIndexOf('\\') + 1),
    path,
    kind: 'file',
    size: file.size ?? file.text?.length ?? 0,
    mtime: file.mtime,
    ignored: false,
    heavy: false,
  });
  const io: DocumentIo = {
    async read(path, force): Promise<ReadResult> {
      reads.push({ path, force });
      const file = store.get(key(path));
      if (file === undefined) throw fail('files.not_found', 'The file does not exist');
      const size = file.size ?? file.text?.length ?? 0;
      if (size > 5_000_000 && !force) return { kind: 'tooLarge', size, limit: 5_000_000 };
      if (file.binary === true) return { kind: 'binary', size, mtime: file.mtime };
      const text = file.text ?? '';
      return {
        kind: 'text',
        text,
        encoding: 'utf8',
        eol: text.includes('\r\n') ? '\r\n' : '\n',
        size,
        mtime: file.mtime,
      };
    },
    async write({ path, text, expectedMtime }) {
      writes.push({ path, text, expectedMtime });
      const file = store.get(key(path));
      if (
        file !== undefined &&
        expectedMtime !== undefined &&
        Math.abs(file.mtime - expectedMtime) > 1
      ) {
        throw fail('files.changed_on_disk', 'The file changed on disk since it was read', {
          path,
          mtime: file.mtime,
        });
      }
      clock += 1000;
      const written: OnDisk = { text, mtime: clock };
      store.set(key(path), written);
      return entryOf(path, written);
    },
    async stat(path) {
      const file = store.get(key(path));
      return file === undefined ? null : entryOf(path, file);
    },
  };
  return {
    io,
    writes,
    reads,
    /** Something else writes the file. */
    change(path: string, text: string): void {
      clock += 1000;
      store.set(key(path), { text, mtime: clock });
    },
    remove(path: string): void {
      store.delete(key(path));
    },
    text: (path: string): string | undefined => store.get(key(path))?.text,
  };
}

/** Resolves when the store says so: no clock involved. */
function until(docs: Documents, ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const off = docs.subscribe(() => {
      if (!ready()) return;
      off();
      resolve();
    });
  });
}

async function opened(files: Record<string, OnDisk>, path = FILE) {
  const d = disk(files);
  const docs = createDocuments(d.io);
  docs.open(path);
  await until(docs, () => docs.get(path)?.phase !== 'loading');
  return { ...d, docs };
}

describe('a file open in the viewer', () => {
  it('is read once, shown with plain line breaks, and starts clean', async () => {
    const { docs, reads } = await opened({ [FILE]: { text: 'one\r\ntwo\r\n', mtime: 10 } });
    const doc = docs.get(FILE);
    expect(doc).toMatchObject({
      phase: 'text',
      text: 'one\ntwo\n',
      draft: null,
      eol: '\r\n',
      mtime: 10,
      conflict: null,
      revision: 1,
    });
    expect(docs.isDirty(FILE)).toBe(false);
    // The same file under another spelling is the same document.
    expect(docs.get('c:/repo/src/APP.ts')).toBe(doc);
    docs.open('c:/repo/src/APP.ts');
    expect(reads).toHaveLength(1);
    expect(docs.paths()).toEqual([FILE]);
  });

  it('becomes dirty when edited and clean again when the edit is taken back', async () => {
    const { docs } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    const seen: boolean[] = [];
    docs.subscribe(() => seen.push(docs.isDirty(FILE)));
    docs.edit(FILE, 'one!\n');
    expect(docs.get(FILE)?.draft).toBe('one!\n');
    expect(docs.get(FILE)?.text).toBe('one\n');
    expect(docs.isDirty(FILE)).toBe(true);
    docs.edit(FILE, 'one\n');
    expect(docs.get(FILE)?.draft).toBeNull();
    expect(docs.isDirty(FILE)).toBe(false);
    expect(seen).toEqual([true, false]);
  });

  it('saves with the line break the file uses, against the version that was read', async () => {
    const { docs, writes, text } = await opened({ [FILE]: { text: 'one\r\ntwo\r\n', mtime: 10 } });
    docs.edit(FILE, 'one\ntwo\nthree\n');
    expect(await docs.save(FILE)).toEqual({ type: 'saved' });
    expect(writes).toEqual([{ path: FILE, text: 'one\r\ntwo\r\nthree\r\n', expectedMtime: 10 }]);
    expect(text(FILE)).toBe('one\r\ntwo\r\nthree\r\n');
    const doc = docs.get(FILE);
    expect(doc).toMatchObject({ text: 'one\ntwo\nthree\n', draft: null, saving: false });
    expect(doc?.mtime).toBeGreaterThan(10);
    // Nothing unsaved: nothing is written.
    expect(await docs.save(FILE)).toEqual({ type: 'idle' });
    expect(writes).toHaveLength(1);
    // The watcher reports the file's own save: it is the version already shown.
    await docs.check(FILE);
    expect(docs.get(FILE)).toBe(doc);
  });

  it('keeps as unsaved what was typed while a save was on its way', async () => {
    const { docs } = await opened({ [FILE]: { text: 'a\n', mtime: 10 } });
    docs.edit(FILE, 'ab\n');
    const saving = docs.save(FILE);
    expect(docs.get(FILE)?.saving).toBe(true);
    // A second save does not start while the first is out.
    expect(await docs.save(FILE)).toEqual({ type: 'idle' });
    docs.edit(FILE, 'abc\n');
    await saving;
    expect(docs.get(FILE)).toMatchObject({ text: 'ab\n', draft: 'abc\n', saving: false });
  });

  it('follows the disk without asking while it is clean', async () => {
    const { docs, change } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    change(FILE, 'one\ntwo\n');
    const phases: string[] = [];
    docs.subscribe(() => phases.push(docs.get(FILE)?.phase ?? 'gone'));
    await docs.check(FILE);
    expect(docs.get(FILE)).toMatchObject({ text: 'one\ntwo\n', draft: null, conflict: null });
    expect(docs.get(FILE)?.revision).toBe(2);
    // The text on screen stayed until the new one was here: no blink through "loading".
    expect(phases).toEqual(['text']);
  });

  it('asks when the disk changes under unsaved edits, and never drops them by itself', async () => {
    const { docs, change, writes, text } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    await docs.check(FILE);
    expect(docs.get(FILE)).toMatchObject({ text: 'one\n', draft: 'mine\n', conflict: 'changed' });
    // Told twice about the same change: still one question.
    const asked = docs.get(FILE);
    await docs.check(FILE);
    expect(docs.get(FILE)).toBe(asked);
    // Until the person chooses, a save writes nothing.
    expect(await docs.save(FILE)).toEqual({ type: 'conflict' });
    expect(writes).toHaveLength(0);
    expect(text(FILE)).toBe('theirs\n');
  });

  it('“Keep mine” overwrites the disk on the next save', async () => {
    const { docs, change, text } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    await docs.check(FILE);
    await docs.resolve(FILE, 'keep');
    expect(docs.get(FILE)).toMatchObject({ draft: 'mine\n', conflict: null });
    expect(await docs.save(FILE)).toEqual({ type: 'saved' });
    expect(text(FILE)).toBe('mine\n');
    expect(docs.isDirty(FILE)).toBe(false);
  });

  it('asks again when the disk changes once more after “Keep mine”', async () => {
    const { docs, change, text } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    await docs.check(FILE);
    await docs.resolve(FILE, 'keep');
    change(FILE, 'theirs again\n');
    // No watcher this time: the save itself is refused by the host.
    expect(await docs.save(FILE)).toEqual({ type: 'conflict' });
    expect(docs.get(FILE)).toMatchObject({ draft: 'mine\n', conflict: 'changed' });
    expect(text(FILE)).toBe('theirs again\n');
  });

  it('“Reload” takes the disk’s version and drops the edits', async () => {
    const { docs, change } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    await docs.check(FILE);
    await docs.resolve(FILE, 'reload');
    expect(docs.get(FILE)).toMatchObject({ text: 'theirs\n', draft: null, conflict: null });
  });

  it('raises the same question when a save finds the disk changed', async () => {
    const { docs, change, text } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    expect(await docs.save(FILE)).toEqual({ type: 'conflict' });
    expect(docs.get(FILE)).toMatchObject({ draft: 'mine\n', conflict: 'changed', saving: false });
    expect(text(FILE)).toBe('theirs\n');
    await docs.resolve(FILE, 'keep');
    expect(await docs.save(FILE)).toEqual({ type: 'saved' });
    expect(text(FILE)).toBe('mine\n');
  });

  it('drops the question when every edit is taken back, and shows what the disk holds', async () => {
    const { docs, change } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    await docs.check(FILE);
    docs.edit(FILE, 'one\n');
    await until(docs, () => docs.get(FILE)?.text === 'theirs\n');
    expect(docs.get(FILE)).toMatchObject({ draft: null, conflict: null });
  });

  it('stays open with its edits when the file is deleted, and a save writes it again', async () => {
    const { docs, remove, text, writes } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    remove(FILE);
    await docs.check(FILE);
    expect(docs.get(FILE)).toMatchObject({
      phase: 'text',
      draft: 'mine\n',
      conflict: 'deleted',
      mtime: null,
    });
    expect(await docs.save(FILE)).toEqual({ type: 'saved' });
    expect(writes[0]?.expectedMtime).toBeUndefined();
    expect(text(FILE)).toBe('mine\n');
    expect(docs.get(FILE)).toMatchObject({ draft: null, conflict: null });
  });

  it('says a clean file is gone, and shows it again when it is back', async () => {
    const { docs, remove, change } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    remove(FILE);
    await docs.check(FILE);
    expect(docs.get(FILE)).toMatchObject({ phase: 'error', error: { code: 'files.not_found' } });
    change(FILE, 'back\n');
    await docs.check(FILE);
    expect(docs.get(FILE)).toMatchObject({ phase: 'text', text: 'back\n', error: null });
  });

  it('discards the edits when told to; under a changed disk it then shows the disk', async () => {
    const { docs, change } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    await docs.discard(FILE);
    expect(docs.get(FILE)).toMatchObject({ text: 'one\n', draft: null });

    docs.edit(FILE, 'mine\n');
    change(FILE, 'theirs\n');
    await docs.check(FILE);
    await docs.discard(FILE);
    expect(docs.get(FILE)).toMatchObject({ text: 'theirs\n', draft: null, conflict: null });
  });

  it('reports a save that failed and keeps the edits', async () => {
    const d = disk({ [FILE]: { text: 'one\n', mtime: 10 } });
    const docs = createDocuments({
      ...d.io,
      write: async () => {
        throw Object.assign(new Error('Access is denied'), { code: 'files.denied' });
      },
    });
    docs.open(FILE);
    await until(docs, () => docs.get(FILE)?.phase === 'text');
    docs.edit(FILE, 'mine\n');
    expect(await docs.save(FILE)).toEqual({
      type: 'failed',
      error: { code: 'files.denied', message: 'Access is denied' },
    });
    expect(docs.get(FILE)).toMatchObject({ draft: 'mine\n', saving: false, conflict: null });
  });

  it('names what cannot be shown as text: not text, too large, unreadable', async () => {
    const { docs, reads } = await opened(
      {
        [FILE]: { binary: true, size: 2048, mtime: 10 },
        [OTHER]: { text: 'x', size: 9_000_000, mtime: 10 },
      },
      FILE,
    );
    expect(docs.get(FILE)).toMatchObject({ phase: 'binary', size: 2048 });
    docs.edit(FILE, 'nope');
    expect(docs.isDirty(FILE)).toBe(false);

    docs.open(OTHER);
    await until(docs, () => docs.get(OTHER)?.phase !== 'loading');
    expect(docs.get(OTHER)).toMatchObject({ phase: 'tooLarge', size: 9_000_000, limit: 5_000_000 });
    // "Load anyway".
    await docs.reload(OTHER, { force: true });
    expect(docs.get(OTHER)).toMatchObject({ phase: 'text', text: 'x' });
    expect(reads.at(-1)).toEqual({ path: OTHER, force: true });

    const missing = 'C:\\repo\\gone.ts';
    docs.open(missing);
    await until(docs, () => docs.get(missing)?.phase !== 'loading');
    expect(docs.get(missing)).toMatchObject({ phase: 'error', error: { code: 'files.not_found' } });
  });

  it('forgets a document when its tab closes', async () => {
    const { docs } = await opened({ [FILE]: { text: 'one\n', mtime: 10 } });
    docs.edit(FILE, 'mine\n');
    docs.drop(FILE);
    expect(docs.get(FILE)).toBeUndefined();
    expect(docs.isDirty(FILE)).toBe(false);
    expect(docs.paths()).toEqual([]);
  });

  it('lets go of clean documents nobody shows, never of unsaved edits', async () => {
    const files: Record<string, OnDisk> = {};
    const names = ['a', 'b', 'c', 'd'].map((name) => `C:\\repo\\${name}.ts`);
    for (const path of names) files[path] = { text: `${path}\n`, mtime: 10 };
    const d = disk(files);
    const docs = createDocuments(d.io, { keepIdle: 1 });
    const releases: (() => void)[] = [];
    for (const path of names) {
      docs.open(path);
      releases.push(docs.retain(path));
    }
    await until(docs, () => names.every((path) => docs.get(path)?.phase === 'text'));
    docs.edit(names[0] as string, 'unsaved\n');
    // Every viewer goes away, the oldest first.
    for (const release of releases) release();
    expect(docs.get(names[0] as string)?.draft).toBe('unsaved\n');
    expect(docs.get(names[1] as string)).toBeUndefined();
    expect(docs.get(names[2] as string)).toBeUndefined();
    // The one shown last is kept for a quick return.
    expect(docs.get(names[3] as string)?.phase).toBe('text');
  });
});
