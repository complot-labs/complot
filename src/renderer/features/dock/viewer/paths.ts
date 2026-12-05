import type { IconName } from '../../../ui/Icon';

/**
 * Windows paths as the viewer needs them: a request may name a file relative
 * to the thread's folder and with either slash; a tab keeps the absolute path
 * with backslashes. Nothing here touches the disk.
 */

const DRIVE = /^[A-Za-z]:[\\/]/;
const SHARE = /^[\\/]{2}[^\\/]/;

export function isAbsolutePath(path: string): boolean {
  return DRIVE.test(path) || SHARE.test(path);
}

/** Backslashes, no `.` or empty parts, `..` resolved, no trailing separator. */
export function normalizePath(path: string): string {
  const share = SHARE.test(path);
  const parts: string[] = [];
  for (const part of path.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      // Never above the drive.
      if (parts.length > 1 || (parts.length === 1 && !/^[A-Za-z]:$/.test(parts[0] as string))) {
        parts.pop();
      }
      continue;
    }
    parts.push(part);
  }
  const first = parts[0];
  if (first !== undefined && /^[A-Za-z]:$/.test(first)) {
    parts[0] = first.toUpperCase();
    if (parts.length === 1) return `${parts[0]}\\`;
  }
  return (share ? '\\\\' : '') + parts.join('\\');
}

/** The absolute form of a path that may be relative to `cwd`. Null when it cannot be told. */
export function absolutePath(cwd: string | null, path: string): string | null {
  const text = path.trim();
  if (text === '') return null;
  if (isAbsolutePath(text)) return normalizePath(text);
  if (cwd === null || !isAbsolutePath(cwd)) return null;
  return normalizePath(`${cwd}\\${text}`);
}

/** Two spellings of one file give one key (Windows ignores case). */
export function pathKey(path: string): string {
  return normalizePath(path).toLowerCase();
}

export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b);
}

export function isInside(folder: string, path: string): boolean {
  const base = pathKey(folder).replace(/\\$/, '');
  const key = pathKey(path);
  return key.startsWith(`${base}\\`);
}

/** The path as the person reads it: relative to the thread's folder with forward slashes, else whole. */
export function relativePath(cwd: string | null, path: string): string {
  const full = normalizePath(path);
  if (cwd === null || !isInside(cwd, full)) return full;
  const base = normalizePath(cwd).replace(/\\$/, '');
  return full
    .slice(base.length + 1)
    .split('\\')
    .join('/');
}

export function baseName(path: string): string {
  const full = path.replace(/[\\/]+$/, '');
  return full.slice(Math.max(full.lastIndexOf('\\'), full.lastIndexOf('/')) + 1);
}

export function dirName(path: string): string {
  const full = normalizePath(path);
  const at = full.lastIndexOf('\\');
  if (at < 0) return full;
  // `C:\file` lives in `C:\`.
  return at === 2 && full[1] === ':' ? full.slice(0, 3) : full.slice(0, at);
}

/** Lower case, without the dot; empty for a name without one (`Makefile`, `.gitignore`). */
export function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

const LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svg: 'xml',
  vue: 'xml',
  svelte: 'xml',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  rb: 'ruby',
  php: 'php',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  swift: 'swift',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  sql: 'sql',
  lua: 'lua',
  pl: 'perl',
  r: 'r',
  m: 'objectivec',
  mm: 'objectivec',
  diff: 'diff',
  patch: 'diff',
  graphql: 'graphql',
  gql: 'graphql',
};

const NAMED: Readonly<Record<string, string>> = {
  makefile: 'makefile',
  gnumakefile: 'makefile',
  '.bashrc': 'bash',
  '.zshrc': 'bash',
  '.gitconfig': 'ini',
  '.editorconfig': 'ini',
  '.npmrc': 'ini',
};

/** The highlighter's name for the language of a file, or `''` when it stays plain. */
export function languageFor(path: string): string {
  const named = NAMED[baseName(path).toLowerCase()];
  if (named !== undefined) return named;
  return LANGUAGES[extensionOf(path)] ?? '';
}

const IMAGES: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'svg',
  'avif',
]);

const PROSE: ReadonlySet<string> = new Set(['md', 'markdown', 'mdx', 'txt', 'log', 'csv', 'rst']);

/** A picture the files domain can hand over as one. */
export function isImagePath(path: string): boolean {
  return IMAGES.has(extensionOf(path));
}

/** A picture that is also text: it can be shown either way. */
export function isVectorPath(path: string): boolean {
  return extensionOf(path) === 'svg';
}

export function isMarkdownPath(path: string): boolean {
  const extension = extensionOf(path);
  return extension === 'md' || extension === 'markdown' || extension === 'mdx';
}

/** The glyph of a file's tab. */
export function iconFor(path: string): IconName {
  const extension = extensionOf(path);
  if (IMAGES.has(extension)) return 'image';
  if (PROSE.has(extension)) return 'file-text';
  return languageFor(path) === '' ? 'file' : 'file-code';
}
