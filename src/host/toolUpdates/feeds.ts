/**
 * Reading the newest version of a tool where its maker publishes it. One small GET per tool,
 * nothing sent but the address; a reply that is not a version is an error, never a guess.
 */
import { versionIn } from '../../shared/toolUpdates';
import type { Feed } from './plans';

/** Long enough for a slow connection, short enough that a dead one does not hold the check. */
export const FEED_TIMEOUT_MS = 15_000;
/** The replies are a few hundred bytes; an install script is a few kilobytes. */
const MAX_BYTES = 256 * 1024;

export type Fetch = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<Response>;

/** The address a feed is read from. The npm registry's dist-tags: a few bytes, not the package. */
export function feedUrl(feed: Feed): string {
  if (feed.kind === 'npm') {
    return `https://registry.npmjs.org/-/package/${feed.package.replace('/', '%2F')}/dist-tags`;
  }
  return feed.url;
}

/** The version a feed's reply names, or null when it names none. */
export function versionOf(feed: Feed, body: string): string | null {
  switch (feed.kind) {
    case 'npm': {
      const tags = JSON.parse(body) as { latest?: unknown };
      return typeof tags.latest === 'string' ? exact(tags.latest) : null;
    }
    case 'json': {
      const record = JSON.parse(body) as { version?: unknown };
      return typeof record.version === 'string' ? exact(record.version) : null;
    }
    case 'text':
      return exact(body.trim());
    case 'script': {
      const match = /^\s*\$version\s*=\s*['"]([^'"]+)['"]/m.exec(body);
      return match?.[1] === undefined ? null : exact(match[1]);
    }
  }
}

/** The whole text is one version, as `versionIn` reads one. */
function exact(text: string): string | null {
  const found = versionIn(text);
  return found !== null && found === text.trim().replace(/^v/, '') ? found : null;
}

export async function readLatest(
  feed: Feed,
  fetcher: Fetch,
  stop: AbortSignal,
  timeoutMs = FEED_TIMEOUT_MS,
): Promise<string> {
  const url = feedUrl(feed);
  const signal = AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]);
  const response = await fetcher(url, {
    signal,
    headers: { accept: feed.kind === 'script' ? 'text/plain' : 'application/json, text/plain' },
  });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const body = await response.text();
  if (body.length > MAX_BYTES) throw new Error(`${new URL(url).host} sent more than expected`);
  let version: string | null;
  try {
    version = versionOf(feed, body);
  } catch {
    version = null;
  }
  if (version === null) throw new Error(`${new URL(url).host} named no version`);
  return version;
}
