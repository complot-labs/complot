import { statSync } from 'node:fs';
import { isAbsolute, normalize, resolve, sep } from 'node:path';
import { RpcError } from '../../shared/rpc/errors';

/**
 * Boundary checks for params that arrive over RPC. The contract's types are
 * compile-time only; everything here assumes the input is hostile.
 */

export function record(value: unknown, what = 'params'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RpcError('invalid_params', `${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function str(value: unknown, name: string, max = 4096): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new RpcError('invalid_params', `${name} must be a non-empty string`);
  }
  if (value.includes('\0')) throw new RpcError('invalid_params', `${name} contains a NUL`);
  return value;
}

export function optStr(value: unknown, name: string, max = 4096): string | null {
  if (value === null || value === undefined) return null;
  return str(value, name, max);
}

/** A string that may be empty (commit bodies, pull request bodies). */
export function textValue(value: unknown, name: string, max = 100_000): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) {
    throw new RpcError('invalid_params', `${name} must be a string`);
  }
  if (value.includes('\0')) throw new RpcError('invalid_params', `${name} contains a NUL`);
  return value;
}

export function bool(value: unknown, name: string, fallback?: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  throw new RpcError('invalid_params', `${name} must be a boolean`);
}

export function optBool(value: unknown, name: string): boolean | null {
  if (value === null || value === undefined) return null;
  return bool(value, name);
}

export function int(
  value: unknown,
  name: string,
  min: number,
  max: number,
  fallback?: number,
): number {
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RpcError('invalid_params', `${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function oneOf<const T extends readonly string[]>(
  value: unknown,
  name: string,
  choices: T,
  fallback?: T[number],
): T[number] {
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !(choices as readonly string[]).includes(value)) {
    throw new RpcError('invalid_params', `${name} must be one of ${choices.join(', ')}`);
  }
  return value as T[number];
}

export function strArray(value: unknown, name: string, maxItems = 10_000): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new RpcError('invalid_params', `${name} must be an array of strings`);
  }
  return value.map((item, index) => str(item, `${name}[${index}]`));
}

export function optStrArray(value: unknown, name: string, maxItems = 10_000): string[] | null {
  if (value === null || value === undefined) return null;
  return strArray(value, name, maxItems);
}

/** An absolute path to an existing directory, normalized. */
export function folderPath(value: unknown, name = 'folder'): string {
  const raw = str(value, name, 1024);
  if (!isAbsolute(raw))
    throw new RpcError('git.invalid_folder', `${name} must be an absolute path`);
  const path = resolve(normalize(raw));
  let isDirectory = false;
  try {
    isDirectory = statSync(path).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) {
    throw new RpcError('git.invalid_folder', `${name} is not an existing folder`, { path });
  }
  return path;
}

/** An absolute path that need not exist (a worktree being removed). */
export function absolutePath(value: unknown, name: string): string {
  const raw = str(value, name, 1024);
  if (!isAbsolute(raw)) throw new RpcError('invalid_params', `${name} must be an absolute path`);
  return resolve(normalize(raw));
}

/**
 * A path relative to a working tree root, with `/` separators. Refuses
 * absolute paths, `..` segments and anything that could read as an option.
 */
export function treePath(value: unknown, name = 'path'): string {
  const raw = str(value, name, 4096).replaceAll('\\', '/');
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.startsWith('-')) {
    throw new RpcError('git.invalid_argument', `${name} must be relative to the repository`, {
      path: raw,
    });
  }
  const parts = raw.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 || parts.some((part) => part === '..')) {
    throw new RpcError('git.invalid_argument', `${name} must stay inside the repository`, {
      path: raw,
    });
  }
  return parts.join('/');
}

export function treePaths(value: unknown, name = 'paths'): string[] {
  if (!Array.isArray(value) || value.length > 50_000) {
    throw new RpcError('invalid_params', `${name} must be an array of paths`);
  }
  return value.map((item, index) => treePath(item, `${name}[${index}]`));
}

/**
 * A revision or ref name as the person or a caller wrote it. Git parses it;
 * here we only refuse what could be taken as an option or break out of an
 * argument (a leading dash, whitespace, control characters).
 */
/** True when the text holds whitespace or a control character. */
function hasControlOrSpace(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(text);
}

export function refName(value: unknown, name = 'ref'): string {
  const raw = str(value, name, 512);
  if (raw.startsWith('-') || hasControlOrSpace(raw)) {
    throw new RpcError('git.invalid_argument', `${name} is not a valid git revision`, { ref: raw });
  }
  return raw;
}

/** An id that becomes part of a ref name (thread ids). */
export function idSegment(value: unknown, name: string): string {
  const raw = str(value, name, 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(raw) || raw.endsWith('.lock') || raw.includes('..')) {
    throw new RpcError(
      'invalid_params',
      `${name} may only contain letters, digits, '.', '_' and '-'`,
    );
  }
  return raw;
}

/** True when `child` is `parent` or inside it (case-insensitive on Windows). */
export function isInside(parent: string, child: string): boolean {
  const a = resolve(parent);
  const b = resolve(child);
  const fold = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const pa = fold(a.endsWith(sep) ? a : a + sep);
  return fold(b) === fold(a) || fold(b).startsWith(pa);
}

export function samePath(a: string, b: string): boolean {
  const fold = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  return fold(resolve(a)) === fold(resolve(b));
}
