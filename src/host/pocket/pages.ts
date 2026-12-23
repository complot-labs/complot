import { createHash } from 'node:crypto';
import { type Dirent, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

/**
 * The page's own files. They are listed once, when the door opens; a request is looked up in that
 * list by its exact address and never becomes a path, so there is nothing to climb out of.
 */

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const SMALLER = new Set(['.html', '.js', '.css', '.svg']);
export const MANIFEST = '/manifest.webmanifest';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

export interface Page {
  readonly type: string;
  readonly tag: string;
  /** Its name says what it holds: it never changes. */
  readonly forever: boolean;
  /** As this browser can take it. */
  body(accepts: string): Promise<{ readonly bytes: Buffer; readonly encoding: string | null }>;
}

function pageAt(file: string, address: string): Page | null {
  const extension = extname(file);
  const type = TYPES[extension];
  if (type === undefined) return null;
  const bytes = readFileSync(file);
  const made = new Map<string, Promise<Buffer>>();
  const as = (encoding: 'br' | 'gzip'): Promise<Buffer> => {
    let one = made.get(encoding);
    if (one === undefined) {
      one =
        encoding === 'br'
          ? br(bytes, {
              params: {
                [constants.BROTLI_PARAM_QUALITY]: 9,
                [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
              },
            })
          : gz(bytes, { level: 9 });
      made.set(encoding, one);
    }
    return one;
  };
  return {
    type,
    tag: `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 27)}"`,
    forever: address.startsWith('/assets/'),
    async body(accepts) {
      if (SMALLER.has(extension) && bytes.length > 1024) {
        for (const encoding of ['br', 'gzip'] as const) {
          if (new RegExp(`(?:^|[,\\s])${encoding}(?:[,;\\s]|$)`).test(accepts)) {
            return { bytes: await as(encoding), encoding };
          }
        }
      }
      return { bytes, encoding: null };
    },
  };
}

export class Pages {
  readonly #pages = new Map<string, Page>();
  readonly #manifest: Readonly<Record<string, unknown>>;

  constructor(folder: string) {
    this.#list(folder, '');
    const index = this.#pages.get('/index.html');
    if (index !== undefined) this.#pages.set('/', index);
    this.#pages.delete('/index.html');
    this.#pages.delete(MANIFEST);
    this.#manifest = readManifest(join(folder, MANIFEST.slice(1)));
  }

  get empty(): boolean {
    return !this.#pages.has('/');
  }

  at(address: string): Page | null {
    return this.#pages.get(address) ?? null;
  }

  /** The app of the Home Screen; `start` is where its icon opens. */
  manifest(start: string): string {
    return JSON.stringify({ ...this.#manifest, id: '/', scope: '/', start_url: start });
  }

  #list(folder: string, address: string): void {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = join(folder, entry.name);
      const its = `${address}/${entry.name}`;
      if (entry.isDirectory()) this.#list(file, its);
      else if (entry.isFile() && /^[\w./-]+$/.test(its)) {
        const page = pageAt(file, its);
        if (page !== null) this.#pages.set(its, page);
      }
    }
  }
}

function readManifest(file: string): Record<string, unknown> {
  try {
    const read = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof read === 'object' && read !== null) return read as Record<string, unknown>;
  } catch {
    // The page works without it; it is only not put on a Home Screen well.
  }
  return { name: 'Complot', short_name: 'Complot', display: 'standalone' };
}
