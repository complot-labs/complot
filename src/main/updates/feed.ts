/**
 * The update feed, read without a dependency: the `latest.yml` the installer
 * build writes beside the installer (version, file name, SHA-512, size). Pure,
 * so it is tested on its own.
 */
import { isVersion } from '../../shared/updates';

export interface FeedRelease {
  readonly version: string;
  /** A plain file name beside `latest.yml`. */
  readonly file: string;
  /** Base64, as the build writes it. */
  readonly sha512: string;
  /** Bytes, when the feed says. */
  readonly size: number | null;
}

/** The code host whose releases page can hold the two files of each release. */
const CODE_HOST = 'github.com';
/** What may follow `owner/repo` on its address and still mean "the newest release". */
const RELEASE_TAILS = new Set(['', 'releases', 'releases/latest', 'releases/latest/download']);

/**
 * The feed's address, when it may be used: `https://`, or plain `http://` to
 * this computer only in development builds (the local feed tests serve).
 *
 * The folder that holds `latest.yml` and the installer; written as the
 * folder, or as the address of its `latest.yml`. On the code host's releases
 * page the repository's address (or its releases, or its latest release) is
 * enough: it becomes the newest release's download folder
 * (`…/releases/latest/download/`), which answers with redirects to that
 * release's files. The installer named in `latest.yml` is resolved against
 * this same folder, never against where a redirect ended (a signed storage
 * address), so it comes from the newest release too.
 */
export function feedUrl(value: string | undefined, packaged: boolean): URL | null {
  if (value === undefined || value.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  url.search = '';
  url.hash = '';
  url.pathname = url.pathname.replace(/\/latest\.yml$/i, '/');
  if (url.hostname === CODE_HOST || url.hostname === `www.${CODE_HOST}`) {
    const [owner, repo, ...rest] = url.pathname.split('/').filter((part) => part !== '');
    if (owner !== undefined && repo !== undefined && RELEASE_TAILS.has(rest.join('/'))) {
      url.hostname = CODE_HOST;
      url.pathname = `/${owner}/${repo.replace(/\.git$/i, '')}/releases/latest/download/`;
    }
  }
  if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`;
  return url;
}

/** Where a release's installer is: beside the feed file. `null` when no release was read. */
export function installerUrl(feed: URL, release: FeedRelease | null): string | null {
  return release === null ? null : new URL(release.file, feed).href;
}

const unquote = (text: string): string => {
  const trimmed = text.trim();
  return /^(['"]).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
};

const SHA512 = /^[A-Za-z0-9+/]{86}==$/;
/** An installer beside the feed file: a name, no folders. */
const FILE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,150}\.exe$/;

/** `latest.yml` to a release, or `null` when it is not one this app can trust. */
export function parseFeed(text: string): FeedRelease | null {
  if (text.length > 64 * 1024) return null;
  let version: string | null = null;
  let path: string | null = null;
  let sha: string | null = null;
  let fileUrl: string | null = null;
  let fileSha: string | null = null;
  let fileSize: number | null = null;
  let inFiles = false;
  let firstFile = true;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    const top = !/^\s/.test(raw);
    const line = raw.trim().replace(/^-\s+/, '');
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const value = unquote(line.slice(colon + 1));
    if (top) {
      inFiles = key === 'files';
      if (key === 'version') version = value;
      else if (key === 'path') path = value;
      else if (key === 'sha512') sha = value;
      continue;
    }
    if (!inFiles) continue;
    if (raw.trimStart().startsWith('-')) {
      // A second file entry: only the first is the installer.
      if (fileUrl !== null) firstFile = false;
    }
    if (!firstFile) continue;
    if (key === 'url') fileUrl = value;
    else if (key === 'sha512') fileSha = value;
    else if (key === 'size') fileSize = Number.parseInt(value, 10);
  }
  const file = fileUrl ?? path;
  const sha512 = fileUrl !== null ? (fileSha ?? sha) : sha;
  if (version === null || !isVersion(version)) return null;
  if (file === null || !FILE.test(file) || file.includes('..')) return null;
  if (sha512 === null || !SHA512.test(sha512)) return null;
  const size = fileSize !== null && Number.isFinite(fileSize) && fileSize > 0 ? fileSize : null;
  return { version, file, sha512, size };
}
