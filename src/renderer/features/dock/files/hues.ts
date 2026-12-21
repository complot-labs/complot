/**
 * The families a file's glyph is tinted by in the Files tab. Each is one calm hue,
 * `--file-<family>` in tokens.css (one lightness and chroma per mode, the hue the only
 * thing that changes), and one rule in files.css. Kept apart from the glyphs so the
 * contrast test can read the list without the icon set.
 */
export const FILE_HUES = [
  'ts',
  'js',
  'style',
  'markup',
  'data',
  'doc',
  'media',
  'script',
  'compiled',
] as const;

export type FileHue = (typeof FILE_HUES)[number];
