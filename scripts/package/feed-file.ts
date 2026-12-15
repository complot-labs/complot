/**
 * The update feed's file, `latest.yml`, written beside the installer after every
 * `pnpm package` (`scripts/feed-file.ts`). The builder writes none (it publishes
 * nothing, `publish: null`); this is the same shape, and the only part the app
 * reads (src/main/updates/feed.ts): the version, the installer's plain file
 * name, its SHA-512 in base64 and its size. Uploaded together with the
 * installer, the two files are one release.
 */
export interface FeedFile {
  readonly version: string;
  /** The installer's file name, no folders. */
  readonly file: string;
  /** Base64. */
  readonly sha512: string;
  readonly size: number;
  readonly date: Date;
}

export function feedFileText({ version, file, sha512, size, date }: FeedFile): string {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${file}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${file}`,
    `sha512: ${sha512}`,
    `releaseDate: '${date.toISOString()}'`,
    '',
  ].join('\n');
}
