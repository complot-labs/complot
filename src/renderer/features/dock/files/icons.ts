import type { IconName } from '../../../ui/Icon';

const CODE = new Set([
  'c',
  'cc',
  'cpp',
  'cs',
  'css',
  'go',
  'h',
  'hpp',
  'html',
  'java',
  'js',
  'jsx',
  'kt',
  'lua',
  'mjs',
  'cjs',
  'php',
  'ps1',
  'py',
  'rb',
  'rs',
  'scss',
  'sh',
  'sql',
  'svelte',
  'swift',
  'ts',
  'tsx',
  'vue',
  'xml',
  'zig',
]);
const DATA = new Set(['json', 'jsonc', 'toml', 'yaml', 'yml', 'lock', 'ini', 'env']);
const TEXT = new Set(['md', 'mdx', 'txt', 'log', 'rst', 'csv']);
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif']);

/** The glyph of a file, by what its name ends with. Four kinds and a plain sheet: the name says the rest. */
export function iconOf(name: string): IconName {
  const dot = name.lastIndexOf('.');
  const ending = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  if (CODE.has(ending)) return 'file-code';
  if (DATA.has(ending)) return 'braces';
  if (TEXT.has(ending)) return 'file-text';
  if (PICTURES.has(ending)) return 'image';
  return 'file';
}
