import type { IconName } from '../../../ui/Icon';
import type { FileHue } from './hues';

/** How a file is drawn in the tree: its glyph, and the hue of its family or none. */
export interface FileLook {
  readonly glyph: IconName;
  /** Null keeps the glyph in the row's own ink: secrets, lock files, what is ignored or unknown. */
  readonly hue: FileHue | null;
}

/** The glyph and the family of each ending. The family decides the hue, the kind the glyph. */
const ENDINGS: readonly (readonly [IconName, FileHue | null, string])[] = [
  ['file-code', 'ts', 'ts tsx mts cts'],
  ['file-code', 'js', 'js jsx mjs cjs'],
  ['file-code', 'style', 'css scss sass less'],
  ['file-code', 'markup', 'html htm xml vue svelte'],
  ['braces', 'data', 'json jsonc json5 yaml yml toml ini cfg conf'],
  ['file-text', 'data', 'csv tsv'],
  ['database', 'data', 'sql db sqlite sqlite3'],
  ['file-text', 'doc', 'md mdx txt rst log pdf'],
  ['image', 'media', 'png jpg jpeg gif webp svg ico bmp avif tif tiff heic'],
  ['video', 'media', 'mp4 mov webm mkv avi m4v'],
  ['audio-lines', 'media', 'mp3 wav ogg flac m4a aac opus'],
  ['type', 'media', 'ttf otf woff woff2'],
  ['square-terminal', 'script', 'sh bash zsh fish ps1 psm1 bat cmd'],
  ['file-code', 'script', 'py rb php lua pl r'],
  ['file-code', 'compiled', 'rs go c h cc cpp cxx hpp hh java kt kts swift cs zig scala dart'],
  // Lock files are written by a tool, never read: their glyph says data, their ink stays quiet.
  ['braces', null, 'lock lockb'],
  ['archive', null, 'zip tar gz tgz 7z rar bz2 xz'],
];

const BY_ENDING: ReadonlyMap<string, FileLook> = new Map(
  ENDINGS.flatMap(([glyph, hue, endings]) =>
    endings.split(' ').map((ending) => [ending, { glyph, hue }] as const),
  ),
);

/** Names with no ending that are read like a document. */
const DOCUMENTS = new Set(['readme', 'license', 'licence', 'changelog', 'authors', 'notice']);

/** A file of settings named after what it configures: `.<name>rc`, `.<name>ignore`, `.<name>config`. */
const SETTINGS = /^\.[\w-]*(rc|ignore|config|attributes)$/;

const PLAIN: FileLook = { glyph: 'file', hue: null };
const SECRETS: FileLook = { glyph: 'key', hue: null };

/**
 * The glyph of a file and the hue of its family, by what its name ends with. What git
 * ignores keeps its glyph and loses the hue: the row is quiet already.
 */
export function lookOf(name: string, ignored = false): FileLook {
  const lower = name.toLowerCase();
  const look = plainLook(lower);
  if (look.hue === null) return look;
  // `<name>-lock.json`, `<name>-lock.yaml`: the ending says data, the name says a tool wrote it.
  const quiet = ignored || /-lock\.[^.]+$/.test(lower);
  return quiet ? { glyph: look.glyph, hue: null } : look;
}

function plainLook(lower: string): FileLook {
  if (lower === '.env' || lower.startsWith('.env.')) return SECRETS;
  const dot = lower.lastIndexOf('.');
  if (dot > 0) return BY_ENDING.get(lower.slice(dot + 1)) ?? PLAIN;
  if (dot === 0) return SETTINGS.test(lower) ? { glyph: 'settings', hue: 'data' } : PLAIN;
  return DOCUMENTS.has(lower) ? { glyph: 'file-text', hue: 'doc' } : PLAIN;
}
