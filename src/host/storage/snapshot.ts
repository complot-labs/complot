import { closeSync, fsyncSync, openSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

/**
 * Reading a whole database takes a moment, and the host must go on answering: both of these run
 * in a thread of their own, with a connection of their own that only reads.
 *
 * `copy` is `VACUUM INTO`: SQLite writes a new, whole database from one consistent reading, with
 * whatever the write-ahead log still holds, while the app goes on writing. It fails on a page it
 * cannot read, so a damaged database never becomes a copy. What it wrote is then checked.
 */
const WORK = `
const { workerData, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { source, target } = workerData;
const check = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare('PRAGMA quick_check(1)').all();
    if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok') {
      throw Object.assign(new Error('The database is damaged'), { errcode: 11 });
    }
  } finally {
    db.close();
  }
};
try {
  if (target !== null) {
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      db.prepare('VACUUM INTO ?').run(target);
    } finally {
      db.close();
    }
  }
  check(target ?? source);
  parentPort.postMessage({ ok: true });
} catch (error) {
  parentPort.postMessage({
    ok: false,
    message: String(error && error.message),
    errcode: typeof error?.errcode === 'number' ? error.errcode : null,
  });
}
`;

export class SnapshotError extends Error {
  override readonly name = 'SnapshotError';
  /** SQLite's own code, when it gave one. */
  readonly errcode: number | null;

  constructor(message: string, errcode: number | null) {
    super(message);
    this.errcode = errcode;
  }
}

function work(data: { source: string; target: string | null }): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORK, { eval: true, workerData: data });
    let settled = false;
    const end = (error: Error | null): void => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      if (error === null) resolve();
      else reject(error);
    };
    worker.on('message', (said: { ok: boolean; message?: string; errcode?: number | null }) =>
      end(
        said.ok ? null : new SnapshotError(said.message ?? 'The copy failed', said.errcode ?? null),
      ),
    );
    worker.on('error', (error) => end(error instanceof Error ? error : new Error(String(error))));
    worker.on('exit', (code) => end(new Error(`The copy stopped (${code})`)));
  });
}

/** Writes a whole, checked copy of the database `source` to the new file `target`, on disk. */
export async function writeCopy(source: string, target: string): Promise<void> {
  await work({ source, target });
  toDisk(target);
}

/** Rejects when `file` is not a whole database. */
export function checkDatabase(file: string): Promise<void> {
  return work({ source: file, target: null });
}

/** What was written to `file` is on the disk, not only in the system's memory. */
export function toDisk(file: string): void {
  const handle = openSync(file, 'r+');
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}
