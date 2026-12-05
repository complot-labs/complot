import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { inlineExtension } from '../../../shared/media';
import type { MediaRef } from '../../../shared/sessions';
import { pictureSize } from './probe';

/**
 * Pictures that reach a thread as bytes (a screenshot a tool returned, an
 * image in a tool's result) are written once to a folder of the thread under
 * the app's data folder, named by their content. Nothing of them goes into
 * the database or over the RPC: items carry the path.
 *
 * Bounded: a picture larger than `pictureCap` is not kept, and when a
 * thread's pictures pass `threadCap` the oldest are let go. A step whose
 * picture was let go shows that it is no longer kept. The folder goes with
 * the thread.
 */

/**
 * The largest picture kept. Tools send pictures well under this (screenshots
 * of a page or a screen are a few hundred kilobytes to a few megabytes; a 4K
 * PNG screenshot is about 10 MB), so only something that is not a screenshot
 * is refused.
 */
export const PICTURE_CAP = 16 * 1024 * 1024;
/**
 * What one thread keeps. About 250 to 800 screenshots: a long agent
 * conversation that looks at pages all day keeps its recent ones, and the
 * disk use of a thread stays bounded.
 */
export const THREAD_CAP = 256 * 1024 * 1024;

/** Where a data folder keeps the pictures of its threads. */
export function mediaRoot(dataDir: string): string {
  return join(dataDir, 'sessions', 'media');
}

const NAME = /^[0-9a-f]{64}\.[a-z0-9]{2,5}$/;
/** A thread id names a folder: nothing in it may climb out. */
const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;

interface Kept {
  readonly bytes: number;
  at: number;
}

export interface MediaStoreOptions {
  readonly root: string;
  readonly pictureCap?: number;
  readonly threadCap?: number;
  readonly now?: () => number;
  readonly log?: { warn(message: string, fields?: Record<string, unknown>): void };
}

export class MediaStore {
  readonly root: string;
  readonly #pictureCap: number;
  readonly #threadCap: number;
  readonly #now: () => number;
  readonly #log: MediaStoreOptions['log'];
  /** What each thread's folder holds, read from disk the first time it is needed. */
  readonly #index = new Map<string, Map<string, Kept>>();

  constructor(options: MediaStoreOptions) {
    this.root = options.root;
    this.#pictureCap = options.pictureCap ?? PICTURE_CAP;
    this.#threadCap = options.threadCap ?? THREAD_CAP;
    this.#now = options.now ?? Date.now;
    this.#log = options.log;
  }

  /** The folder of one thread. */
  dirOf(threadId: string): string {
    if (!THREAD_ID.test(threadId)) throw new Error('not a thread id');
    return join(this.root, threadId);
  }

  /**
   * Keeps a picture that arrived as base64 and returns its entry. A type that
   * is never kept gives `null`; a picture over the cap gives an entry whose
   * file does not exist (the step says it was not kept).
   */
  put(threadId: string, mime: string, base64: string, origin: MediaRef['origin']): MediaRef | null {
    const extension = inlineExtension(mime);
    if (extension === null) return null;
    // Decoded size, from the length alone: an oversized picture is never decoded.
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    const estimate = Math.floor((base64.length * 3) / 4) - padding;
    const dir = this.dirOf(threadId);
    if (estimate > this.#pictureCap) {
      const id = createHash('sha256').update(base64).digest('hex');
      return this.#ref(join(dir, `${id}${extension}`), estimate, null, origin);
    }
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length === 0) return null;
    const id = createHash('sha256').update(bytes).digest('hex');
    const name = `${id}${extension}`;
    const path = join(dir, name);
    const index = this.#read(threadId);
    const size = pictureSize(bytes);
    const now = this.#now();
    const known = index.get(name);
    if (known !== undefined && existsSync(path)) {
      known.at = now;
      try {
        utimesSync(path, new Date(now), new Date(now));
      } catch {
        // Kept either way; only its age is not renewed.
      }
      return this.#ref(path, bytes.length, size, origin);
    }
    try {
      mkdirSync(dir, { recursive: true });
      const partial = join(dir, `${name}.${process.pid}.part`);
      writeFileSync(partial, bytes);
      renameSync(partial, path);
    } catch (error) {
      this.#log?.warn('a picture could not be kept', { error });
      return this.#ref(path, bytes.length, size, origin);
    }
    index.set(name, { bytes: bytes.length, at: now });
    this.#trim(threadId, name);
    return this.#ref(path, bytes.length, size, origin);
  }

  /** Bytes a thread keeps now. */
  usage(threadId: string): number {
    let total = 0;
    for (const kept of this.#read(threadId).values()) total += kept.bytes;
    return total;
  }

  /** Removes a thread's pictures. */
  removeThread(threadId: string): void {
    this.#index.delete(threadId);
    rmSync(this.dirOf(threadId), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }

  /** Copies a thread's pictures for its fork. */
  copyThread(from: string, to: string): void {
    const source = this.dirOf(from);
    if (!existsSync(source)) return;
    cpSync(source, this.dirOf(to), { recursive: true, force: true });
    this.#index.delete(to);
  }

  /** Whether a path is one of this thread's kept pictures (or was). */
  holds(threadId: string, path: string): boolean {
    const dir = this.dirOf(threadId).toLowerCase();
    const lower = path.toLowerCase();
    return lower.startsWith(`${dir}\\`) || lower.startsWith(`${dir}/`);
  }

  #ref(
    path: string,
    bytes: number,
    size: { width: number; height: number } | null,
    origin: MediaRef['origin'],
  ): MediaRef {
    return {
      kind: 'image',
      path,
      name: path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1),
      bytes,
      width: size?.width ?? null,
      height: size?.height ?? null,
      origin,
      stored: true,
    };
  }

  #read(threadId: string): Map<string, Kept> {
    let index = this.#index.get(threadId);
    if (index !== undefined) return index;
    index = new Map();
    const dir = this.dirOf(threadId);
    if (existsSync(dir)) {
      for (const name of readdirSync(dir)) {
        if (!NAME.test(name)) continue;
        try {
          const info = statSync(join(dir, name));
          if (info.isFile()) index.set(name, { bytes: info.size, at: info.mtimeMs });
        } catch {
          // Gone between the listing and the look: nothing to count.
        }
      }
    }
    this.#index.set(threadId, index);
    return index;
  }

  /** Lets the oldest pictures go until the thread is under its cap; never the one just kept. */
  #trim(threadId: string, keep: string): void {
    const index = this.#read(threadId);
    let total = 0;
    for (const kept of index.values()) total += kept.bytes;
    if (total <= this.#threadCap) return;
    const oldest = [...index.entries()]
      .filter(([name]) => name !== keep)
      .sort((a, b) => a[1].at - b[1].at);
    for (const [name, kept] of oldest) {
      if (total <= this.#threadCap) break;
      try {
        unlinkSync(join(this.dirOf(threadId), name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue;
      }
      index.delete(name);
      total -= kept.bytes;
    }
  }
}
