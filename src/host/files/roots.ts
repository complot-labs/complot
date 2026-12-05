import { realpath } from 'node:fs/promises';
import { win32 } from 'node:path';
import { RpcError } from '../../shared/rpc/errors';
import { pathText } from './validate';

/**
 * The folders the person opened (projects, worktrees, agents' workspaces), and
 * the one check every renderer path goes through: resolved, it must stay
 * inside one of them — lexically and after following links and junctions.
 */

/** Returns folders that are roots right now (e.g. every project's folder). */
export type RootSource = () => readonly string[] | Promise<readonly string[]>;

const fold = (path: string): string => path.toLowerCase();

/** Normalizes an absolute Windows path: resolved, no trailing separator (except a drive root). */
export function normalizeRoot(path: string): string {
  const resolved = win32.resolve(path);
  return resolved.length > 3 && resolved.endsWith('\\') ? resolved.slice(0, -1) : resolved;
}

/** Whether `child` is `parent` or inside it (Windows rules: case-insensitive, `\` separated). */
export function isInside(parent: string, child: string): boolean {
  const a = fold(normalizeRoot(parent));
  const b = fold(normalizeRoot(child));
  if (a === b) return true;
  return b.startsWith(a.endsWith('\\') ? a : `${a}\\`);
}

function outside(path: string): RpcError {
  return new RpcError('files.outside_root', 'The path is outside the folders open in the app', {
    path,
  });
}

/** Device namespaces and alternate data streams never name a plain file. */
function checkShape(path: string): void {
  if (/^[\\/][\\/][?.][\\/]/.test(path)) {
    throw new RpcError('files.invalid_path', 'Device paths are not allowed', { path });
  }
  const afterDrive = /^[a-zA-Z]:/.test(path) ? path.slice(2) : path;
  if (afterDrive.includes(':')) {
    throw new RpcError('files.invalid_path', 'Alternate data streams are not allowed', { path });
  }
}

async function deepestRealPath(path: string): Promise<string | null> {
  let current = path;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = await realpath(current);
      return rest.length === 0 ? real : win32.join(real, ...rest.reverse());
    } catch {
      const parent = win32.dirname(current);
      if (parent === current) return null;
      rest.push(win32.basename(current));
      current = parent;
    }
  }
}

export interface Resolved {
  /** The resolved absolute path (as asked for, not with links followed). */
  readonly path: string;
  /** The root it lives in. */
  readonly root: string;
}

export class RootRegistry {
  readonly #explicit = new Map<string, { path: string; refs: number }>();
  readonly #sources = new Set<RootSource>();
  #cache: { at: number; roots: string[] } | null = null;
  readonly #realRoots = new Map<string, { at: number; real: string | null }>();

  /** Registers a root; the returned function removes this registration. */
  allow(path: string): () => void {
    const root = normalizeRoot(path);
    const key = fold(root);
    const entry = this.#explicit.get(key);
    if (entry === undefined) this.#explicit.set(key, { path: root, refs: 1 });
    else entry.refs++;
    this.#cache = null;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const current = this.#explicit.get(key);
      if (current === undefined) return;
      current.refs--;
      if (current.refs <= 0) this.#explicit.delete(key);
      this.#cache = null;
    };
  }

  addSource(source: RootSource): () => void {
    this.#sources.add(source);
    this.#cache = null;
    return () => {
      this.#sources.delete(source);
      this.#cache = null;
    };
  }

  async roots(fresh = false): Promise<string[]> {
    if (!fresh && this.#cache !== null && Date.now() - this.#cache.at < 2000) {
      return this.#cache.roots;
    }
    const all = new Map<string, string>();
    for (const { path } of this.#explicit.values()) all.set(fold(path), path);
    for (const source of this.#sources) {
      try {
        for (const path of await source()) {
          if (win32.isAbsolute(path)) all.set(fold(normalizeRoot(path)), normalizeRoot(path));
        }
      } catch {
        // a source that fails contributes nothing
      }
    }
    const roots = [...all.values()];
    this.#cache = { at: Date.now(), roots };
    return roots;
  }

  async #realRoot(root: string): Promise<string | null> {
    const cached = this.#realRoots.get(fold(root));
    if (cached !== undefined && Date.now() - cached.at < 10_000) return cached.real;
    const real = await realpath(root).catch(() => null);
    if (real !== null) this.#realRoots.set(fold(root), { at: Date.now(), real });
    return real;
  }

  /**
   * Resolves a path from the renderer (absolute, or relative to `base`) and
   * refuses it unless it lives inside a root.
   */
  async resolve(input: unknown, base?: string): Promise<Resolved> {
    const text = pathText(input);
    checkShape(text);
    let full: string;
    if (win32.isAbsolute(text) && /^([a-zA-Z]:[\\/]|[\\/][\\/])/.test(text)) {
      full = normalizeRoot(text);
    } else {
      if (base === undefined) {
        throw new RpcError('files.invalid_path', 'The path must be absolute', { path: text });
      }
      const from = await this.resolve(base);
      full = normalizeRoot(win32.resolve(from.path, text));
    }
    checkShape(full);
    let roots = (await this.roots()).filter((root) => isInside(root, full));
    // A folder opened a moment ago may not be in the short-lived cache yet.
    if (roots.length === 0) roots = (await this.roots(true)).filter((root) => isInside(root, full));
    roots.sort((a, b) => b.length - a.length);
    for (const root of roots) {
      const realRoot = await this.#realRoot(root);
      if (realRoot === null) continue;
      const real = await deepestRealPath(full);
      if (real !== null && isInside(realRoot, real)) return { path: full, root };
    }
    throw outside(full);
  }

  /** Like `resolve`, but answers instead of throwing. */
  async contains(path: string): Promise<boolean> {
    try {
      await this.resolve(path);
      return true;
    } catch {
      return false;
    }
  }
}

/** Windows file names that cannot be created or are reserved devices. */
export function checkName(name: string): void {
  const invalid =
    name === '' ||
    name === '.' ||
    name === '..' ||
    name.length > 255 ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
    /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
    /[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i.test(name);
  if (invalid) {
    throw new RpcError('files.invalid_name', 'Windows does not allow this name', { name });
  }
}
