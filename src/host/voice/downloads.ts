import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  copyFile,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DownloadErrorCode, InstallState } from '../../shared/voice';

/**
 * Downloads one pinned file, the careful way: checks free space first, writes
 * to `<file>.partial`, resumes with a Range request, hashes while streaming,
 * verifies size and SHA-256, and only then renames into place, leaving a
 * `<file>.sha256` beside it so later checks need not read a gigabyte again.
 * A file already on this computer with the same hash is copied instead.
 * The file is never executed; it is data for the speech engine.
 */

export interface PinnedDownload {
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
  /** Final path. */
  readonly dest: string;
}

export interface DownloadDeps {
  readonly fetch?: typeof fetch;
  /** Free bytes on the volume of `dir`. */
  readonly freeSpace?: (dir: string) => Promise<number>;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Files that may already hold the same bytes (another data folder of this app). */
  readonly candidates?: (download: PinnedDownload) => readonly string[];
  /** No byte for this long is a dropped connection. */
  readonly idleTimeoutMs?: number;
  readonly progressIntervalMs?: number;
}

export class DownloadError extends Error {
  readonly code: DownloadErrorCode;
  constructor(code: DownloadErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export class Cancelled extends Error {
  constructor() {
    super('The download was cancelled');
  }
}

/** Space left over after a download, so the disk is never filled to the brim. */
export const SPACE_MARGIN = 64 * 1024 * 1024;
const MAX_ATTEMPTS = 6;
/** A server that asks to wait longer than this is reported, not waited for. */
const MAX_RETRY_AFTER_S = 60;
const USER_AGENT = 'Complot';

export const partialPath = (dest: string): string => `${dest}.partial`;
export const hashPath = (dest: string): string => `${dest}.sha256`;

async function sizeOf(file: string): Promise<number | null> {
  try {
    return (await stat(file)).size;
  } catch {
    return null;
  }
}

/** True when `dest` is in place with its size and verified hash recorded. */
export async function isVerified(download: PinnedDownload): Promise<boolean> {
  if ((await sizeOf(download.dest)) !== download.bytes) return false;
  try {
    return (await readFile(hashPath(download.dest), 'utf8')).trim() === download.sha256;
  } catch {
    return false;
  }
}

async function defaultFreeSpace(dir: string): Promise<number> {
  const info = await statfs(dir);
  return Number(info.bavail) * Number(info.bsize);
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Cancelled());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Cancelled());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Seconds a `Retry-After` header asks for: delta seconds or an HTTP date. */
export function retryAfterSeconds(header: string | null, now = Date.now()): number | null {
  if (header === null || header.trim() === '') return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

async function hashFile(file: string, hash: Hash, signal: AbortSignal): Promise<void> {
  const stream = createReadStream(file, { highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    if (signal.aborted) {
      stream.destroy();
      throw new Cancelled();
    }
    hash.update(chunk as Buffer);
  }
}

async function sha256Of(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  await hashFile(file, hash, signal);
  return hash.digest('hex');
}

export interface DownloadProgress {
  /** Bytes of this file in place so far. */
  readonly received: number;
  readonly state: InstallState;
}

/**
 * Downloads (or resumes, or reuses) one file. Resolves when it is verified in
 * place; rejects with {@link DownloadError} or {@link Cancelled}.
 */
export async function download(
  pinned: PinnedDownload,
  signal: AbortSignal,
  onProgress: (received: number, waitSeconds: number | null) => void,
  onVerifying: () => void,
  deps: DownloadDeps = {},
): Promise<void> {
  if (await isVerified(pinned)) return;
  const doFetch = deps.fetch ?? fetch;
  const freeSpace = deps.freeSpace ?? defaultFreeSpace;
  const sleep = deps.sleep ?? defaultSleep;
  const idleTimeoutMs = deps.idleTimeoutMs ?? 60_000;
  const interval = deps.progressIntervalMs ?? 250;
  const dir = dirname(pinned.dest);
  const partial = partialPath(pinned.dest);
  await mkdir(dir, { recursive: true });

  const finish = async (): Promise<void> => {
    await rename(partial, pinned.dest);
    await writeFile(hashPath(pinned.dest), `${pinned.sha256}\n`);
  };

  // The same bytes may already be here: in place without their record, or in
  // another data folder of this app.
  const reusable = [pinned.dest, ...(deps.candidates?.(pinned) ?? [])];
  for (const candidate of reusable) {
    if ((await sizeOf(candidate)) !== pinned.bytes) continue;
    onVerifying();
    if ((await sha256Of(candidate, signal)) !== pinned.sha256) continue;
    if (candidate === pinned.dest) {
      await writeFile(hashPath(pinned.dest), `${pinned.sha256}\n`);
      return;
    }
    if ((await freeSpace(dir)) < pinned.bytes + SPACE_MARGIN) {
      throw new DownloadError('disk_full', 'Not enough free space');
    }
    await copyFile(candidate, partial);
    if ((await sha256Of(partial, signal)) !== pinned.sha256) {
      await rm(partial, { force: true });
      continue;
    }
    await finish();
    return;
  }

  let attempt = 0;
  let lastError: string | null = null;
  for (;;) {
    if (signal.aborted) throw new Cancelled();
    let have = (await sizeOf(partial)) ?? 0;
    if (have > pinned.bytes) {
      await rm(partial, { force: true });
      have = 0;
    }
    if ((await freeSpace(dir)) < pinned.bytes - have + SPACE_MARGIN) {
      throw new DownloadError('disk_full', 'Not enough free space');
    }

    // What is already on disk feeds the hash before new bytes do.
    const hash = createHash('sha256');
    if (have > 0) {
      onVerifying();
      await hashFile(partial, hash, signal);
    }
    onProgress(have, null);
    if (have === pinned.bytes) {
      onVerifying();
      if (hash.digest('hex') !== pinned.sha256) {
        await rm(partial, { force: true });
        throw new DownloadError('hash_mismatch', 'The file is not the one expected');
      }
      await finish();
      return;
    }

    const idle = new AbortController();
    const requestSignal = AbortSignal.any([signal, idle.signal]);
    let idleTimer = setTimeout(() => idle.abort(), idleTimeoutMs);
    const resetIdle = (): void => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => idle.abort(), idleTimeoutMs);
    };

    const io: BodyIo = { interval, resetIdle, onProgress, onVerifying, finish };
    let retryWait: number | null = null;
    try {
      const response = await doFetch(pinned.url, {
        headers: {
          'user-agent': USER_AGENT,
          ...(have > 0 ? { range: `bytes=${have}-` } : {}),
        },
        redirect: 'follow',
        signal: requestSignal,
      });

      if (response.status === 416) {
        // The server does not accept our offset: start over.
        await response.body?.cancel();
        await rm(partial, { force: true });
        throw new Retry(0);
      }
      if (response.status === 429 || response.status >= 500) {
        await response.body?.cancel();
        const asked = retryAfterSeconds(response.headers.get('retry-after'));
        if (asked !== null && asked > MAX_RETRY_AFTER_S) {
          throw new DownloadError('server_busy', `The server asked to wait ${asked} s`);
        }
        throw new Retry(asked ?? 2 ** attempt);
      }
      if (!response.ok || response.body === null) {
        await response.body?.cancel();
        throw new DownloadError('http', `The server answered ${response.status}`);
      }

      let offset = 0;
      if (response.status === 206) {
        const range = /^bytes (\d+)-/.exec(response.headers.get('content-range') ?? '');
        offset = range === null ? -1 : Number(range[1]);
        if (offset !== have) {
          await response.body.cancel();
          await rm(partial, { force: true });
          throw new Retry(0);
        }
      } else if (have > 0) {
        // The server ignored the range and sends everything: start over.
        return await receiveBody(pinned, response.body, 0, createHash('sha256'), io);
      }
      return await receiveBody(pinned, response.body, offset, hash, io);
    } catch (error) {
      clearTimeout(idleTimer);
      if (error instanceof DownloadError || error instanceof Cancelled) throw error;
      if (signal.aborted) throw new Cancelled();
      if (error instanceof Retry) {
        retryWait = error.seconds;
      } else if (isNoSpace(error)) {
        throw new DownloadError('disk_full', 'The disk filled up');
      } else {
        lastError = messageOf(error);
        retryWait = 2 ** attempt;
      }
    } finally {
      clearTimeout(idleTimer);
    }

    // Bytes arrived this time: a later failure starts a fresh count.
    if (((await sizeOf(partial)) ?? 0) > have) attempt = 0;
    attempt++;
    if (attempt >= MAX_ATTEMPTS) {
      throw new DownloadError('network', lastError ?? 'The server kept failing');
    }
    if (retryWait !== null && retryWait > 0) {
      onProgress((await sizeOf(partial)) ?? 0, retryWait);
      await sleep(retryWait * 1000, signal);
    }
  }
}

interface BodyIo {
  readonly interval: number;
  resetIdle(): void;
  onProgress(received: number, waitSeconds: number | null): void;
  onVerifying(): void;
  finish(): Promise<void>;
}

async function receiveBody(
  pinned: PinnedDownload,
  body: ReadableStream<Uint8Array>,
  start: number,
  running: Hash,
  io: BodyIo,
): Promise<void> {
  const partial = partialPath(pinned.dest);
  const file = await open(partial, start === 0 ? 'w' : 'a');
  let received = start;
  let lastReport = 0;
  let oversized = false;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      io.resetIdle();
      if (received + value.byteLength > pinned.bytes) {
        await reader.cancel();
        oversized = true;
        break;
      }
      await file.write(value);
      running.update(value);
      received += value.byteLength;
      const now = Date.now();
      if (now - lastReport >= io.interval) {
        lastReport = now;
        io.onProgress(received, null);
      }
    }
  } finally {
    await file.close();
  }
  if (oversized) {
    await rm(partial, { force: true });
    throw new DownloadError('hash_mismatch', 'The file is larger than expected');
  }
  io.onProgress(received, null);
  if (received !== pinned.bytes) {
    // The connection ended early: resume from here.
    throw new Retry(0);
  }
  io.onVerifying();
  if (running.digest('hex') !== pinned.sha256) {
    await rm(partial, { force: true });
    throw new DownloadError('hash_mismatch', 'The file is not the one expected');
  }
  await io.finish();
}

class Retry extends Error {
  readonly seconds: number;
  constructor(seconds: number) {
    super('retry');
    this.seconds = seconds;
  }
}

function isNoSpace(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOSPC';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
