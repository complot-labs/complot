import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, relative, sep } from 'node:path';

/**
 * Page files shown as a browser would get them from a site: one small
 * read-only server per project folder, on this computer's loopback address
 * only (never the network, so Windows never asks about its firewall).
 *
 * A server and not the browser's own file reading: a page's modules
 * (`<script type="module">`), its `fetch` of a file beside it and its paths
 * from the root (`/style.css`) only work when the page comes from a server.
 * Each folder gets its own port, so a path from the root is the folder's.
 *
 * What it serves: files under the folder, read as they are now (never kept,
 * never cached by the page), with their own type. Nothing whose name starts
 * with a dot (`.env`, `.git`), nothing outside the folder (also through a
 * link), nothing but GET and HEAD.
 */

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

/** How many folders are served at once; the one used longest ago closes first. */
const MAX_SERVERS = 8;

export function typeOf(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The file a request names under a folder, or null when it names nothing that
 * may be served: a part that starts with a dot (`..`, `.env`), a bad escape.
 */
export function fileOfRequest(root: string, url: string): string | null {
  const path = url.split(/[?#]/, 1)[0] ?? '/';
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  const parts = decoded.split(/[\\/]+/).filter((part) => part !== '');
  if (parts.some((part) => part.startsWith('.') || part.includes(':') || part.includes('\0'))) {
    return null;
  }
  return join(root, ...parts);
}

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-z]:/i.test(rel));
};

function refuse(res: ServerResponse, status: number): void {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(status === 404 ? 'Not found' : 'Not allowed');
}

async function serve(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    refuse(res, 405);
    return;
  }
  let file = fileOfRequest(root, req.url ?? '/');
  if (file === null) {
    refuse(res, 404);
    return;
  }
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      file = join(file, 'index.html');
      info = await stat(file);
    }
    // A link inside the folder that points out of it is not followed.
    if (!info.isFile() || !inside(root, await realpath(file))) {
      refuse(res, 404);
      return;
    }
    res.writeHead(200, {
      'content-type': typeOf(file),
      'content-length': info.size,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    refuse(res, 404);
  }
}

interface Served {
  readonly server: Server;
  readonly port: number;
  usedAt: number;
}

export class PageServers {
  readonly #served = new Map<string, Promise<Served>>();
  #closed = false;

  /** The address of a file under a folder, its server started when the folder has none. */
  async urlOf(root: string, file: string): Promise<string> {
    const served = await this.#serverFor(root);
    served.usedAt = Date.now();
    const path = relative(root, file)
      .split(/[\\/]+/)
      .filter((part) => part !== '')
      .map((part) => encodeURIComponent(part))
      .join('/');
    return `http://127.0.0.1:${served.port}/${/^index\.html?$/i.test(path) ? '' : path}`;
  }

  /** The port each folder is served on (the preview never takes these for a project's server). */
  async ports(): Promise<number[]> {
    const all = await Promise.all([...this.#served.values()].map((item) => item.catch(() => null)));
    return all.flatMap((item) => (item === null ? [] : [item.port]));
  }

  close(): void {
    this.#closed = true;
    for (const served of this.#served.values()) {
      void served
        .then((item) => {
          item.server.close();
          item.server.closeAllConnections();
        })
        .catch(() => undefined);
    }
    this.#served.clear();
  }

  #serverFor(root: string): Promise<Served> {
    const key = root.toLowerCase();
    const known = this.#served.get(key);
    if (known !== undefined) return known;
    if (this.#closed) return Promise.reject(new Error('the page servers are closed'));
    const starting = (async (): Promise<Served> => {
      const real = await realpath(root);
      const server = createServer((req, res) => {
        void serve(real, req, res);
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      return { server, port, usedAt: Date.now() };
    })();
    this.#served.set(key, starting);
    starting.catch(() => this.#served.delete(key));
    void starting.then(() => this.#trim()).catch(() => undefined);
    return starting;
  }

  async #trim(): Promise<void> {
    if (this.#served.size <= MAX_SERVERS) return;
    const entries = await Promise.all(
      [...this.#served].map(async ([key, item]) => [key, await item.catch(() => null)] as const),
    );
    const oldest = entries
      .filter((entry): entry is readonly [string, Served] => entry[1] !== null)
      .sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
    if (oldest === undefined) return;
    this.#served.delete(oldest[0]);
    oldest[1].server.close();
    oldest[1].server.closeAllConnections();
  }
}
