import { mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type { DatabaseCopy } from '../../shared/storage';
import { writeCopy } from './snapshot';

/**
 * Copies of the app's one database, in `<data folder>/copies`: one before the first migration
 * of a new version and one a day at a quiet moment. The last three are kept.
 *
 * WHAT THIS DELETES: files directly inside `<data folder>/copies` whose whole name is one this
 * module gives (`COPY` or `PART` below), and only when three newer whole copies exist (`COPY`)
 * or when they are what a copy that never ended left behind (`PART`). Never the database itself,
 * never a folder, never anything of another name, and nothing outside that folder: every name
 * comes from listing it, and one with a separator cannot match. When a copy fails, only its own
 * unfinished file goes and the copies from before stay.
 */

export const DATABASE_FILE = 'complot.db';
export const COPIES_KEPT = 3;
/** The room that must be left on the disk after a copy: a nearly full one is left alone. */
export const ROOM_LEFT = 1024 * 1024 * 1024;
/** A daily copy is due this long after the last one of any kind. */
export const DAY_MS = 24 * 60 * 60_000;

/** `complot-20261221-094512-day.db`, `complot-20261221-094512-before-0.2.21.db` (UTC). */
const COPY = /^complot-(\d{8})-(\d{6})-(day|before-[0-9a-z.]{1,32})[.]db$/;
/** The same while it is being written (SQLite may put a journal beside it). */
const PART = /^complot-\d{8}-\d{6}-(day|before-[0-9a-z.]{1,32})[.]db[.]part(-journal|-wal|-shm)?$/;

export interface CopiesOptions {
  readonly dataDir: string;
  readonly log: Logger;
  readonly now?: () => number;
  /** Replaceable in tests: the free bytes of the disk that holds a folder. */
  readonly freeBytes?: (folder: string) => number;
  readonly write?: (source: string, target: string) => Promise<void>;
}

export function diskFree(folder: string): number {
  const { bavail, bsize } = statfsSync(folder);
  return bavail * bsize;
}

function stampOf(at: number): string {
  return new Date(at).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function timeOf(day: string, time: string): number {
  const part = (text: string, from: number, to: number) => Number(text.slice(from, to));
  return Date.UTC(
    part(day, 0, 4),
    part(day, 4, 6) - 1,
    part(day, 6, 8),
    part(time, 0, 2),
    part(time, 2, 4),
    part(time, 4, 6),
  );
}

export class Copies {
  readonly folder: string;
  readonly #source: string;
  readonly #o: CopiesOptions;
  readonly #now: () => number;

  constructor(options: CopiesOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.folder = join(options.dataDir, 'copies');
    this.#source = join(options.dataDir, DATABASE_FILE);
  }

  /** The whole copies, newest first. */
  list(): DatabaseCopy[] {
    let names: string[];
    try {
      names = readdirSync(this.folder, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name);
    } catch {
      return [];
    }
    return names
      .map((name) => {
        const [, day, time] = COPY.exec(name) ?? [];
        return day === undefined || time === undefined ? null : { name, at: timeOf(day, time) };
      })
      .filter((copy): copy is DatabaseCopy => copy !== null && Number.isFinite(copy.at))
      .sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
  }

  /** The path of a copy in the list; null for any other name. */
  pathOf(name: string): string | null {
    return this.list().some((copy) => copy.name === name) ? join(this.folder, name) : null;
  }

  /** Before the first migration of `version`, once per version: a second start finds it made. */
  async beforeVersion(version: string): Promise<void> {
    const kind = `before-${version.toLowerCase().replace(/[^0-9a-z.]/g, '') || 'update'}`;
    if (this.list().some((copy) => copy.name.endsWith(`-${kind}.db`))) return;
    await this.#make(kind);
  }

  /** Whether the last copy of any kind is a day old. */
  dayDue(): boolean {
    const now = this.#now();
    // One dated ahead (the clock went back) says nothing about today.
    const last = this.list().find((copy) => copy.at <= now);
    return last === undefined || now - last.at >= DAY_MS;
  }

  day(): Promise<boolean> {
    return this.#make('day');
  }

  /** Makes one copy, then lets go of the ones over the three. False when it was not made. */
  async #make(kind: string): Promise<boolean> {
    const name = `complot-${stampOf(this.#now())}-${kind}.db`;
    const target = join(this.folder, name);
    const part = `${target}.part`;
    const started = performance.now();
    try {
      mkdirSync(this.folder, { recursive: true });
      this.#clearParts();
      const size = sizeOf(this.#source) + sizeOf(`${this.#source}-wal`);
      const free = (this.#o.freeBytes ?? diskFree)(this.folder);
      if (free - size < ROOM_LEFT) {
        this.#o.log.warn('no copy of the database: the disk is nearly full', { kind, free, size });
        return false;
      }
      await (this.#o.write ?? writeCopy)(this.#source, part);
      renameSync(part, target);
      this.#o.log.info('database copied', {
        name,
        bytes: sizeOf(target),
        ms: Math.round(performance.now() - started),
      });
    } catch (error) {
      this.#o.log.warn('the database could not be copied', { kind, error });
      this.#clearParts();
      return false;
    }
    this.#trim();
    return true;
  }

  /** Deletes the copies past the three newest (see the note at the top). */
  #trim(): void {
    for (const { name } of this.list().slice(COPIES_KEPT)) this.#delete(name);
  }

  /** Deletes what copies that never ended left (see the note at the top). */
  #clearParts(): void {
    try {
      for (const name of readdirSync(this.folder)) if (PART.test(name)) this.#delete(name);
    } catch {
      // No folder yet.
    }
  }

  #delete(name: string): void {
    if (!COPY.test(name) && !PART.test(name)) return;
    try {
      // Not recursive: a folder of that name is not a copy, and stays.
      rmSync(join(this.folder, name));
    } catch (error) {
      this.#o.log.warn('an old copy of the database stayed', { name, error });
    }
  }
}

function sizeOf(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}
