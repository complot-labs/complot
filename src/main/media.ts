import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { nativeImage, protocol } from 'electron';
import type { Logger } from '../node/log';
import type { Contract } from '../shared/contract';
import { MEDIA_SCHEME, type MediaAccess, parseMediaUrl } from '../shared/media';
import type { RpcClient } from '../shared/rpc/client';

/**
 * Serves the pictures, clips and sounds of a conversation to the window on
 * their own scheme, never on the app's origin. The window names a thread and
 * a path; the host decides whether that thread may show that file, and only
 * then is it read. Thumbnails are made here, from the operating system's own
 * thumbnailer, so a long thread never decodes full pictures while it scrolls;
 * the originals are read only by the viewer. Clips are served in ranges.
 */

/** Pictures smaller than this are served as they are: decoding them is cheap. */
const THUMB_FROM_BYTES = 160 * 1024;
/** Thumbnails kept in memory, by size. */
const THUMB_CACHE_BYTES = 24 * 1024 * 1024;
/** Formats the system thumbnailer reads; anything else is served whole. */
const THUMBABLE = new Set([
  'image/png',
  'image/jpeg',
  'image/bmp',
  'image/webp',
  'video/mp4',
  'video/quicktime',
]);

/** Must run before `ready`, with the app's own scheme. */
export const MEDIA_PRIVILEGES = {
  scheme: MEDIA_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
} as const;

class ThumbCache {
  readonly #entries = new Map<string, Buffer>();
  #bytes = 0;

  get(key: string): Buffer | undefined {
    const found = this.#entries.get(key);
    if (found === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, found);
    return found;
  }

  set(key: string, value: Buffer): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    this.#bytes += value.length;
    while (this.#bytes > THUMB_CACHE_BYTES) {
      const oldest = this.#entries.entries().next();
      if (oldest.done === true) break;
      this.#entries.delete(oldest.value[0]);
      this.#bytes -= oldest.value[1].length;
    }
  }
}

function headers(found: MediaAccess, origin: string | null, extra: Record<string, string>) {
  return {
    'content-type': found.mime,
    'x-content-type-options': 'nosniff',
    // Whatever the file holds, it is never a page: no script, no frame, no form.
    'content-security-policy':
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
    'cache-control': 'no-cache',
    ...(origin === null ? {} : { 'access-control-allow-origin': origin, vary: 'origin' }),
    ...extra,
  };
}

async function thumbnail(path: string, width: number): Promise<Buffer | null> {
  let image: Electron.NativeImage | null = null;
  try {
    image = await nativeImage.createThumbnailFromPath(path, { width, height: width });
  } catch {
    image = null;
  }
  if (image === null || image.isEmpty()) {
    const full = nativeImage.createFromPath(path);
    if (full.isEmpty()) return null;
    const size = full.getSize();
    image = size.width > width ? full.resize({ width, quality: 'good' }) : full;
  }
  return image.toPNG();
}

/** `bytes=a-b`, `bytes=a-`, `bytes=-n` → the inclusive range, or null for the whole file. */
export function rangeOf(
  header: string | null,
  size: number,
): { start: number; end: number } | null {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null || size === 0) return null;
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return null;
  if (from === '') {
    const tail = Math.min(Number(to), size);
    return tail <= 0 ? null : { start: size - tail, end: size - 1 };
  }
  const start = Number(from);
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (start > end || start >= size) return null;
  return { start, end };
}

async function fileResponse(
  found: MediaAccess,
  rangeHeader: string | null,
  origin: string | null,
): Promise<Response> {
  const size = (await stat(found.path)).size;
  const range = rangeOf(rangeHeader, size);
  if (rangeHeader !== null && range === null && /^bytes=/.test(rangeHeader)) {
    return new Response(null, {
      status: 416,
      headers: headers(found, origin, { 'content-range': `bytes */${size}` }),
    });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const stream =
    size === 0
      ? null
      : (Readable.toWeb(createReadStream(found.path, { start, end })) as ReadableStream);
  return new Response(stream, {
    status: range === null ? 200 : 206,
    headers: headers(found, origin, {
      'accept-ranges': 'bytes',
      'content-length': String(size === 0 ? 0 : end - start + 1),
      ...(range === null ? {} : { 'content-range': `bytes ${start}-${end}/${size}` }),
    }),
  });
}

export interface MediaServerOptions {
  readonly client: RpcClient<Contract>;
  readonly log: Logger;
  /** Origins of the app's own pages: only they may read a file's bytes from a script. */
  readonly origins: readonly string[];
}

export function serveMedia(options: MediaServerOptions): void {
  const thumbs = new ThumbCache();
  const making = new Map<string, Promise<Buffer | null>>();
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const asked = parseMediaUrl(request.url);
    if (asked === null || (request.method !== 'GET' && request.method !== 'HEAD')) {
      return new Response(null, { status: 400 });
    }
    const requester = request.headers.get('origin');
    const origin = requester !== null && options.origins.includes(requester) ? requester : null;
    let found: MediaAccess | null;
    try {
      found = await options.client.call(
        'media.access',
        { threadId: asked.threadId, path: asked.path },
        { timeoutMs: 5000 },
      );
    } catch (error) {
      options.log.warn('media access failed', { error });
      return new Response(null, { status: 503 });
    }
    if (found === null) return new Response(null, { status: 404 });
    try {
      if (asked.width !== null && THUMBABLE.has(found.mime)) {
        // Scaled down whenever the picture is wider than the box asks for: a 30 kB
        // screenshot is still 960 pixels wide, and 2 MB once decoded.
        const big =
          found.kind === 'video' ||
          (found.width ?? 0) > asked.width ||
          (found.width == null && found.bytes > THUMB_FROM_BYTES);
        if (big) {
          const key = `${found.path}|${found.mtime}|${found.bytes}|${asked.width}`;
          let body = thumbs.get(key);
          if (body === undefined) {
            let pending = making.get(key);
            if (pending === undefined) {
              pending = thumbnail(found.path, asked.width).finally(() => making.delete(key));
              making.set(key, pending);
            }
            const made = await pending;
            if (made !== null) {
              thumbs.set(key, made);
              body = made;
            }
          }
          if (body !== undefined) {
            return new Response(new Uint8Array(body), {
              headers: headers({ ...found, mime: 'image/png' }, origin, {
                'content-length': String(body.length),
              }),
            });
          }
          // A clip without a frame to show: the window draws its glyph instead.
          if (found.kind === 'video') return new Response(null, { status: 404 });
        }
      }
      if (found.kind === 'video' && asked.width !== null)
        return new Response(null, { status: 404 });
      return await fileResponse(found, request.headers.get('range'), origin);
    } catch (error) {
      options.log.warn('media not served', { error });
      return new Response(null, { status: 404 });
    }
  });
}
