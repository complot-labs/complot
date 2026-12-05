import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Cancelled,
  DownloadError,
  download,
  hashPath,
  isVerified,
  type PinnedDownload,
  partialPath,
  retryAfterSeconds,
} from './downloads';

const BODY = randomBytes(300_000);
const SHA = createHash('sha256').update(BODY).digest('hex');

type Mode =
  | 'ok'
  /** Sends the first `cut` bytes, then drops the connection. */
  | 'cut'
  /** Ignores Range and always sends everything with 200. */
  | 'no-range'
  /** Answers 503 with Retry-After `retryAfter` for the first `failures` requests. */
  | 'busy'
  /** Sends slowly, forever (for cancelling). */
  | 'slow';

let server: Server;
let base = '';
let mode: Mode = 'ok';
let cut = 0;
let failures = 0;
let retryAfter = '1';
let requests: Array<{ range: string | undefined }> = [];

function handle(request: IncomingMessage, response: ServerResponse): void {
  requests.push({ range: request.headers.range });
  if (mode === 'busy' && failures > 0) {
    failures--;
    response.writeHead(503, { 'retry-after': retryAfter });
    response.end();
    return;
  }
  const match = /^bytes=(\d+)-$/.exec(request.headers.range ?? '');
  const start = mode !== 'no-range' && match !== null ? Number(match[1]) : 0;
  if (start >= BODY.length) {
    response.writeHead(416);
    response.end();
    return;
  }
  const rest = BODY.subarray(start);
  const headers: Record<string, string | number> = {
    'content-type': 'application/octet-stream',
    'content-length': rest.length,
  };
  if (start > 0) headers['content-range'] = `bytes ${start}-${BODY.length - 1}/${BODY.length}`;
  response.writeHead(start > 0 ? 206 : 200, headers);
  if (mode === 'cut' && start === 0) {
    response.write(rest.subarray(0, cut), () => response.destroy());
    return;
  }
  if (mode === 'slow') {
    const timer = setInterval(() => response.write(rest.subarray(0, 1000)), 20);
    response.on('close', () => clearInterval(timer));
    return;
  }
  response.end(rest);
}

let dir = '';
let n = 0;

function pinned(overrides: Partial<PinnedDownload> = {}): PinnedDownload {
  n++;
  return {
    url: `${base}/model.gguf`,
    bytes: BODY.length,
    sha256: SHA,
    dest: join(dir, `case-${n}`, 'model.gguf'),
    ...overrides,
  };
}

const noSleep = { waits: [] as number[] };
const deps = {
  sleep: async (ms: number) => {
    noSleep.waits.push(ms);
  },
  freeSpace: async () => 10 * 1024 * 1024 * 1024,
  progressIntervalMs: 0,
};

beforeAll(async () => {
  dir = join(tmpdir(), `complot-voice-dl-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mode = 'ok';
  cut = 0;
  failures = 0;
  retryAfter = '1';
  requests = [];
  noSleep.waits = [];
});

const quiet = () => undefined;

describe('model downloads', () => {
  it('downloads, verifies and renames into place with its hash recorded', async () => {
    const file = pinned();
    const seen: number[] = [];
    await download(file, new AbortController().signal, (r) => seen.push(r), quiet, deps);
    expect(readFileSync(file.dest).equals(BODY)).toBe(true);
    expect(readFileSync(hashPath(file.dest), 'utf8').trim()).toBe(SHA);
    expect(existsSync(partialPath(file.dest))).toBe(false);
    expect(seen.at(-1)).toBe(BODY.length);
    expect(await isVerified(file)).toBe(true);
    // Already verified: nothing is fetched again.
    requests = [];
    await download(file, new AbortController().signal, quiet, quiet, deps);
    expect(requests).toHaveLength(0);
  });

  it('resumes a dropped connection with a Range request', async () => {
    mode = 'cut';
    cut = 120_000;
    const file = pinned();
    await download(file, new AbortController().signal, quiet, quiet, deps);
    expect(readFileSync(file.dest).equals(BODY)).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[0]?.range).toBeUndefined();
    // Whatever arrived before the drop is kept: the second request asks for the rest.
    expect(requests[1]?.range).toMatch(/^bytes=[1-9][0-9]*-$/);
  });

  it('resumes a partial file left by an earlier run', async () => {
    const file = pinned();
    mkdirSync(join(file.dest, '..'), { recursive: true });
    writeFileSync(partialPath(file.dest), BODY.subarray(0, 50_000));
    await download(file, new AbortController().signal, quiet, quiet, deps);
    expect(requests.map((r) => r.range)).toEqual(['bytes=50000-']);
    expect(readFileSync(file.dest).equals(BODY)).toBe(true);
  });

  it('starts over when the server ignores the range', async () => {
    mode = 'no-range';
    const file = pinned();
    mkdirSync(join(file.dest, '..'), { recursive: true });
    writeFileSync(partialPath(file.dest), BODY.subarray(0, 50_000));
    await download(file, new AbortController().signal, quiet, quiet, deps);
    expect(readFileSync(file.dest).equals(BODY)).toBe(true);
  });

  it('refuses a file whose hash does not match, and leaves nothing behind', async () => {
    const file = pinned({ sha256: 'a'.repeat(64) });
    const error = await download(file, new AbortController().signal, quiet, quiet, deps).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DownloadError);
    expect((error as DownloadError).code).toBe('hash_mismatch');
    expect(existsSync(file.dest)).toBe(false);
    expect(existsSync(partialPath(file.dest))).toBe(false);
  });

  it('refuses a file larger than pinned', async () => {
    const file = pinned({ bytes: BODY.length - 10 });
    const error = await download(file, new AbortController().signal, quiet, quiet, deps).catch(
      (e: unknown) => e,
    );
    expect((error as DownloadError).code).toBe('hash_mismatch');
    expect(existsSync(partialPath(file.dest))).toBe(false);
  });

  it('waits as long as the server asks, then succeeds', async () => {
    mode = 'busy';
    failures = 2;
    retryAfter = '3';
    const waits: Array<number | null> = [];
    const file = pinned();
    await download(file, new AbortController().signal, (_, w) => waits.push(w), quiet, deps);
    expect(noSleep.waits).toEqual([3000, 3000]);
    expect(waits).toContain(3);
    expect(readFileSync(file.dest).equals(BODY)).toBe(true);
  });

  it('reports a server that asks to wait too long instead of hanging', async () => {
    mode = 'busy';
    failures = 1;
    retryAfter = '3600';
    const error = await download(pinned(), new AbortController().signal, quiet, quiet, deps).catch(
      (e: unknown) => e,
    );
    expect((error as DownloadError).code).toBe('server_busy');
  });

  it('gives up after repeated failures', async () => {
    mode = 'busy';
    failures = 100;
    retryAfter = '';
    const error = await download(pinned(), new AbortController().signal, quiet, quiet, deps).catch(
      (e: unknown) => e,
    );
    expect((error as DownloadError).code).toBe('network');
    expect(noSleep.waits).toEqual([1000, 2000, 4000, 8000, 16_000]);
  });

  it('checks free space before writing a byte', async () => {
    const file = pinned();
    const error = await download(file, new AbortController().signal, quiet, quiet, {
      ...deps,
      freeSpace: async () => BODY.length,
    }).catch((e: unknown) => e);
    expect((error as DownloadError).code).toBe('disk_full');
    expect(requests).toHaveLength(0);
    expect(existsSync(partialPath(file.dest))).toBe(false);
  });

  it('stops when cancelled', async () => {
    mode = 'slow';
    const controller = new AbortController();
    const file = pinned();
    const running = download(file, controller.signal, quiet, quiet, deps);
    setTimeout(() => controller.abort(), 150);
    await expect(running).rejects.toBeInstanceOf(Cancelled);
    expect(existsSync(file.dest)).toBe(false);
  });

  it('reuses an identical file already on this computer', async () => {
    const elsewhere = join(dir, 'other-data', 'model.gguf');
    mkdirSync(join(elsewhere, '..'), { recursive: true });
    writeFileSync(elsewhere, BODY);
    const wrong = join(dir, 'other-data', 'wrong.gguf');
    writeFileSync(wrong, randomBytes(BODY.length));
    const file = pinned();
    await download(file, new AbortController().signal, quiet, quiet, {
      ...deps,
      candidates: () => [wrong, elsewhere],
    });
    expect(requests).toHaveLength(0);
    expect(readFileSync(file.dest).equals(BODY)).toBe(true);
    expect(await isVerified(file)).toBe(true);
  });

  it('reads Retry-After as seconds or a date', () => {
    expect(retryAfterSeconds('5')).toBe(5);
    expect(retryAfterSeconds(null)).toBeNull();
    expect(retryAfterSeconds('nonsense')).toBeNull();
    const now = Date.parse('2026-12-05T10:00:00Z');
    expect(retryAfterSeconds('Sat, 05 Dec 2026 10:00:30 GMT', now)).toBe(30);
  });
});
