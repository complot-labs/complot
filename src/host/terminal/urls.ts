/**
 * Spots local server addresses (`http://localhost:5173`, `127.0.0.1`) in a
 * terminal's output so the interface can offer to open them. The session
 * hands over each finished screen line (wrapped rows joined), never the raw
 * stream: a shell redraws the command line on every key, and the stream would
 * report every half-typed address.
 */

const LOCAL_URL =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{1,5}))?(?:\/[^\s"'<>`|\\^{}]*)?/gi;
const TRAILING = /[.,;:!?)\]}'"]+$/;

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

  constructor(max = 8) {
    this.#max = max;
  }

  get urls(): readonly string[] {
    return [...this.#seen];
  }

  /** Reads one finished line; returns true when a new address was found. */
  feedLine(line: string): boolean {
    if (!line.includes('://')) return false;
    let added = false;
    for (const match of line.matchAll(LOCAL_URL)) {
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
