/**
 * The notices of what the app ships that others wrote: written by the build
 * (`scripts/build/notices.ts`) beside the window's files as
 * `third-party.json`, read by Settings › About.
 */

export interface NoticeText {
  /** The file it came from, inside its package (`LICENSE`, `NOTICE.md`…). */
  readonly file: string;
  readonly text: string;
}

export interface NoticePackage {
  readonly name: string;
  readonly version: string;
  /** As the package declares it (an SPDX expression, usually). */
  readonly license: string;
  /** Its license and notice files; empty when the package carries none. */
  readonly texts: readonly NoticeText[];
}

export interface NoticesFile {
  readonly packages: readonly NoticePackage[];
  /** Notices that do not belong to a package: fonts, speech models, the C runtime. */
  readonly other: readonly NoticeText[];
}

/** Where the window finds it, relative to its own page. */
export const NOTICES_FILE = 'third-party.json';

/** A file read across a process boundary, or `null` when it is not one. */
export function parseNotices(value: unknown): NoticesFile | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.packages) || !Array.isArray(v.other)) return null;
  const text = (x: unknown): x is NoticeText =>
    typeof x === 'object' &&
    x !== null &&
    typeof (x as NoticeText).file === 'string' &&
    typeof (x as NoticeText).text === 'string';
  const packages: NoticePackage[] = [];
  for (const entry of v.packages as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return null;
    const p = entry as Record<string, unknown>;
    if (typeof p.name !== 'string' || typeof p.version !== 'string') return null;
    if (typeof p.license !== 'string' || !Array.isArray(p.texts) || !p.texts.every(text)) {
      return null;
    }
    packages.push({
      name: p.name,
      version: p.version,
      license: p.license,
      texts: p.texts as NoticeText[],
    });
  }
  const other = v.other as unknown[];
  if (!other.every(text)) return null;
  return { packages, other: other as NoticeText[] };
}
