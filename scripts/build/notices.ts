/**
 * Build step: the notices of everything the app ships that others wrote.
 *
 * Each of the three builds (main, preload, renderer) reports the packages
 * whose code ended up in its output (a module that left at least one byte in
 * a chunk or in a worker's, or a file it emitted, such as a font), and the packages it leaves
 * outside the bundle to load at run time (`node-pty`, the speech engine).
 * The packages the speech step copies into `out/node_modules` are read from
 * there, as they ship. The renderer build runs last (electron-vite builds
 * main, preload, renderer, in that order) and writes
 * `out/renderer/third-party.json`: every package with its version, the
 * license it declares and the text of its license and notice files, plus the
 * notices that belong to no package (fonts, speech models, the C runtime).
 * Settings › About reads that file.
 */
import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { builtinModules } from 'node:module';
import { join, relative, resolve } from 'node:path';
import {
  NOTICES_FILE,
  type NoticePackage,
  type NoticesFile,
  type NoticeText,
} from '../../src/shared/notices.ts';

/** File names that carry a license or a notice. */
const NOTICE_NAME =
  /^(licen[cs]e|copying|notice|copyright|third[-_ ]party[-_ ]notices?)([-_.].*)?$/i;
/** Folders inside a package that hold more of them. */
const NOTICE_FOLDER = /^(licen[cs]es|third[-_]party[-_]licen[cs]es)$/i;
const MAX_TEXT = 256 * 1024;
const BUILTINS = new Set(builtinModules);

/** The text the build writes beside the C runtime it copies for the speech engine. */
const RUNTIME_NOTICE =
  'vcruntime140.dll, vcruntime140_1.dll and msvcp140.dll are the Microsoft Visual C++ ' +
  'runtime, redistributed under the Microsoft Visual Studio license terms for ' +
  'redistributable code. Electron and Chromium carry their notices in LICENSE.electron.txt ' +
  'and LICENSES.chromium.html, beside the app.';

interface Manifest {
  readonly name?: string;
  readonly version?: string;
  readonly license?: string | { readonly type?: string };
  readonly licenses?: readonly { readonly type?: string }[];
  readonly repository?: string | { readonly url?: string };
}

/** The repository a package says it comes from, without the folder inside it; '' when it says none. */
export function sourceOf(repository: Manifest['repository']): string {
  const url = typeof repository === 'string' ? repository : (repository?.url ?? '');
  const parts = /github\.com[/:]([^/]+)\/([^/#]+)/.exec(url);
  return parts === null ? '' : `${parts[1]}/${parts[2]?.replace(/\.git$/, '')}`.toLowerCase();
}

/**
 * Packages that ship as several from one repository often keep the license in one of them: one
 * with no text of its own takes that of a sibling under the same license.
 */
export function shareTexts(
  packages: readonly NoticePackage[],
  sources: ReadonlyMap<string, string>,
): NoticePackage[] {
  return packages.map((one) => {
    const source = sources.get(one.name) ?? '';
    if (one.texts.length > 0 || source === '') return one;
    const sibling = packages.find(
      (other) =>
        other.texts.length > 0 &&
        other.license === one.license &&
        sources.get(other.name) === source,
    );
    return sibling === undefined ? one : { ...one, texts: sibling.texts };
  });
}

/** The folder of the package a module path sits in, or `null` for the app's own code. */
export function packageFolder(id: string, root: string): string | null {
  const clean = (id.startsWith('\0') ? id.slice(1) : id).split('?')[0] ?? '';
  if (clean === '' || !/[\\/]node_modules[\\/]|^node_modules[\\/]/.test(clean)) return null;
  const path = resolve(root, clean).replaceAll('\\', '/');
  const marker = '/node_modules/';
  const at = path.lastIndexOf(marker);
  if (at === -1) return null;
  const parts = path.slice(at + marker.length).split('/');
  const first = parts[0] ?? '';
  if (first === '' || first === '.pnpm' || first === '.bin') return null;
  const name = first.startsWith('@') ? `${first}/${parts[1] ?? ''}` : first;
  if (name.endsWith('/')) return null;
  return path.slice(0, at + marker.length) + name;
}

/** A bare import left outside the bundle: its package name, or `null` for built-ins and files. */
export function externalPackage(specifier: string): string | null {
  if (specifier.startsWith('node:') || specifier.startsWith('.') || specifier.startsWith('/')) {
    return null;
  }
  if (/^[A-Za-z]:[\\/]/.test(specifier)) return null;
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : (parts[0] ?? '');
  if (name === '' || name === 'electron' || BUILTINS.has(name)) return null;
  return name;
}

function licenseOf(manifest: Manifest): string {
  if (typeof manifest.license === 'string') return manifest.license;
  if (manifest.license?.type !== undefined) return manifest.license.type;
  const many = (manifest.licenses ?? []).map((entry) => entry.type ?? '').filter(Boolean);
  return many.length > 0 ? `(${many.join(' OR ')})` : '';
}

function readText(path: string): string | null {
  try {
    if (statSync(path).size > MAX_TEXT) return null;
    return readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trimEnd();
  } catch {
    return null;
  }
}

/** The license and notice files of a package: at its root and in a `licenses` folder. */
export function noticeTexts(folder: string): NoticeText[] {
  const texts: NoticeText[] = [];
  const look = (dir: string, prefix: string, depth: number): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        if (depth === 0 && NOTICE_FOLDER.test(entry.name)) {
          look(join(dir, entry.name), `${prefix}${entry.name}/`, depth + 1);
        }
        continue;
      }
      // Inside a licenses folder every file is a notice; at the root only the named ones.
      if (depth === 0 && !NOTICE_NAME.test(entry.name)) continue;
      const text = readText(join(dir, entry.name));
      if (text !== null && text !== '') texts.push({ file: `${prefix}${entry.name}`, text });
    }
  };
  look(folder, '', 0);
  return texts;
}

function readPackage(folder: string): (NoticePackage & { readonly source: string }) | null {
  let manifest: Manifest;
  try {
    manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Manifest;
  } catch {
    return null;
  }
  if (manifest.name === undefined) return null;
  return {
    name: manifest.name,
    version: manifest.version ?? '',
    license: licenseOf(manifest),
    texts: noticeTexts(folder),
    source: sourceOf(manifest.repository),
  };
}

/** Finds an installed package the way Node would, from `root` upwards. */
function findInstalled(name: string, root: string): string | null {
  let dir = resolve(root);
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    const up = resolve(dir, '..');
    if (up === dir) return null;
    dir = up;
  }
}

/** The packages a folder like `out/node_modules` holds (scoped ones included). */
function installedIn(modules: string): string[] {
  const folders: string[] = [];
  let names: string[];
  try {
    names = readdirSync(modules);
  } catch {
    return folders;
  }
  for (const name of names.sort()) {
    const path = join(modules, name);
    if (name.startsWith('@')) {
      for (const inner of readdirSync(path).sort()) folders.push(join(path, inner));
    } else if (existsSync(join(path, 'package.json'))) {
      folders.push(path);
    }
  }
  return folders;
}

interface ChunkLike {
  readonly type: 'chunk';
  readonly modules: Readonly<Record<string, { readonly renderedLength: number }>>;
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
}

interface AssetLike {
  readonly type: 'asset';
  readonly originalFileNames?: readonly string[];
}

export interface NoticesOptions {
  /** The project folder. */
  readonly root: string;
  /** The build's `out` folder. */
  readonly out: string;
  /** Files of notices that belong to no package (fonts, speech models). */
  readonly extra: string;
  /** Packages whose text ships without a module of theirs in a chunk (a stylesheet). */
  readonly always?: readonly string[];
}

export interface NoticesPlugin {
  readonly name: string;
  readonly apply: 'build';
  generateBundle(options: unknown, bundle: Readonly<Record<string, ChunkLike | AssetLike>>): void;
  closeBundle(): void;
}

/**
 * One collector for the three builds: `plugin('main')`, `plugin('preload')`,
 * `plugin('renderer')`, and `plugin('worker')` for the window's workers, which
 * are bundled on their own. The renderer's writes the file.
 */
export function thirdPartyNotices(options: NoticesOptions): {
  plugin(target: 'main' | 'preload' | 'renderer' | 'worker'): NoticesPlugin;
} {
  const folders = new Set<string>();
  const externals = new Set<string>();

  const collect: NoticesPlugin['generateBundle'] = (_options, bundle) => {
    for (const [file, item] of Object.entries(bundle)) {
      if (item.type === 'chunk') {
        for (const [id, info] of Object.entries(item.modules)) {
          if (info.renderedLength <= 0) continue;
          const folder = packageFolder(id, options.root);
          if (folder !== null) folders.add(folder);
        }
        for (const specifier of [...item.imports, ...item.dynamicImports]) {
          if (specifier in bundle || specifier === file) continue;
          const name = externalPackage(specifier);
          if (name !== null) externals.add(name);
        }
      } else {
        for (const original of item.originalFileNames ?? []) {
          const folder = packageFolder(original, options.root);
          if (folder !== null) folders.add(folder);
        }
      }
    }
  };

  const write = (): void => {
    const byName = new Map<string, NoticePackage>();
    const sources = new Map<string, string>();
    const add = (folder: string): void => {
      const found = readPackage(folder);
      if (found === null || byName.has(found.name)) return;
      const { source, ...notice } = found;
      byName.set(found.name, notice);
      sources.set(found.name, source);
    };
    // The copies that ship first: they are what the person gets.
    for (const folder of installedIn(join(options.out, 'node_modules'))) add(folder);
    for (const folder of folders) add(folder);
    for (const name of [...externals, ...(options.always ?? [])]) {
      const folder = findInstalled(name, options.root);
      if (folder !== null) add(folder);
    }
    const other: NoticeText[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else {
          const text = readText(path);
          if (text !== null && text !== '') {
            other.push({ file: relative(options.extra, path).replaceAll('\\', '/'), text });
          }
        }
      }
    };
    if (existsSync(options.extra)) walk(options.extra);
    other.push({ file: 'microsoft-c-runtime', text: RUNTIME_NOTICE });
    const file: NoticesFile = {
      packages: shareTexts([...byName.values()], sources).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
      other,
    };
    writeFileSync(join(options.out, 'renderer', NOTICES_FILE), JSON.stringify(file));
  };

  return {
    plugin(target) {
      return {
        name: `complot-notices-${target}`,
        apply: 'build',
        generateBundle: collect,
        closeBundle() {
          if (target === 'renderer') write();
        },
      };
    },
  };
}
