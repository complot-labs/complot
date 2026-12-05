/**
 * Spots local server addresses (`http://localhost:5173`, `127.0.0.1`) in a
 * terminal's output so the interface can offer to open them. Works on the raw
 * stream: escape sequences are removed, and an address split across chunks is
 * only taken once something follows it, so a half-printed port is never
 * reported.
 */

const ESCAPES =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal escape sequences is the point
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[()#][0-9A-Za-z]|[@-Z\\-_])/g;
const LOCAL_URL =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{1,5}))?(?:\/[^\s"'<>`|\\^{}]*)?/gi;
const TRAILING = /[.,;:!?)\]}'"]+$/;
const CARRY = 512;

export function normalizeLocalUrl(raw: string): string | undefined {
  const trimmed = raw.replace(TRAILING, '');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (url.port !== '') {
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return undefined;
  }
  if (url.hostname === '0.0.0.0' || url.hostname === '[::]') url.hostname = 'localhost';
  const text = url.toString();
  return url.pathname === '/' && url.search === '' && url.hash === '' && !trimmed.endsWith('/')
    ? text.slice(0, -1)
    : text;
}

export class LocalUrlDetector {
  readonly #seen = new Set<string>();
  readonly #max: number;
  #carry = '';

  constructor(max = 8) {
    this.#max = max;
  }

  get urls(): readonly string[] {
    return [...this.#seen];
  }

  /** Feeds output; returns true when a new address was found. */
  feed(data: string): boolean {
    const raw = this.#carry + data;
    this.#carry = raw.length > CARRY ? raw.slice(-CARRY) : raw;
    if (!raw.includes('://')) return false;
    const text = raw.replace(ESCAPES, '');
    let added = false;
    for (const match of text.matchAll(LOCAL_URL)) {
      const end = (match.index ?? 0) + match[0].length;
      if (end >= text.length) continue; // may still be printing
      const url = normalizeLocalUrl(match[0]);
      if (url === undefined || this.#seen.has(url)) continue;
      this.#seen.add(url);
      added = true;
      if (this.#seen.size > this.#max) {
        const oldest = this.#seen.values().next().value;
        if (oldest !== undefined) this.#seen.delete(oldest);
      }
    }
    return added;
  }
}
