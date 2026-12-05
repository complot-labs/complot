import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { win32 } from 'node:path';
import type { FileEncoding, FileEntry, ReadResult } from '../../shared/files';
import { RpcError } from '../../shared/rpc/errors';
import { entryOf } from './list';
import { checkName } from './roots';
import { decodeText, detectEol, encodeText, UnencodableError } from './text';

/** Text larger than this needs an explicit "load anyway". */
export const TEXT_LIMIT = 5 * 1024 * 1024;
/** Nothing larger is ever read as text. */
export const TEXT_HARD_LIMIT = 100 * 1024 * 1024;
export const IMAGE_LIMIT = 25 * 1024 * 1024;

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

function notFound(path: string): RpcError {
  return new RpcError('files.not_found', 'The file does not exist', { path });
}

function fsError(error: unknown, path: string): RpcError {
  const code = (error as { code?: unknown }).code;
  if (code === 'ENOENT') return notFound(path);
  if (code === 'EEXIST')
    return new RpcError('files.exists', 'Something with this name already exists', { path });
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return new RpcError(
      'files.denied',
      'Windows refused access (the file may be open elsewhere or protected)',
      {
        path,
      },
    );
  }
  return new RpcError(
    'files.failed',
    error instanceof Error ? error.message : 'The file operation failed',
    {
      path,
    },
  );
}

export async function readText(path: string, force: boolean): Promise<ReadResult> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(path);
  } catch (error) {
    throw fsError(error, path);
  }
  if (info.isDirectory()) throw new RpcError('files.is_directory', 'This is a folder', { path });
  if (info.size > TEXT_HARD_LIMIT) {
    throw new RpcError('files.too_large', 'The file is too large to open as text', {
      path,
      size: info.size,
    });
  }
  if (info.size > TEXT_LIMIT && !force)
    return { kind: 'tooLarge', size: info.size, limit: TEXT_LIMIT };
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw fsError(error, path);
  }
  const decoded = decodeText(bytes);
  const mtime = Math.round(info.mtimeMs);
  if (decoded === null) return { kind: 'binary', size: bytes.length, mtime };
  return {
    kind: 'text',
    text: decoded.text,
    encoding: decoded.encoding,
    eol: detectEol(decoded.text),
    size: bytes.length,
    mtime,
  };
}

export async function readImage(
  path: string,
): Promise<{ dataUrl: string; mime: string; size: number }> {
  const mime = IMAGE_TYPES[win32.extname(path).toLowerCase()];
  if (mime === undefined)
    throw new RpcError('files.not_image', 'This is not an image file', { path });
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(path);
  } catch (error) {
    throw fsError(error, path);
  }
  if (!info.isFile()) throw new RpcError('files.is_directory', 'This is a folder', { path });
  if (info.size > IMAGE_LIMIT) {
    throw new RpcError('files.too_large', 'The image is too large to preview', {
      path,
      size: info.size,
    });
  }
  const bytes = await readFile(path).catch((error: unknown) => {
    throw fsError(error, path);
  });
  return { dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, mime, size: bytes.length };
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes through a temporary file in the same folder, flushed, then renamed
 * over the target, so a crash never leaves a half-written file.
 */
export async function writeText(
  path: string,
  text: string,
  encoding: FileEncoding,
  expectedMtime: number | undefined,
): Promise<FileEntry> {
  const current = await stat(path).catch(() => null);
  if (current?.isDirectory())
    throw new RpcError('files.is_directory', 'This is a folder', { path });
  if (
    expectedMtime !== undefined &&
    current !== null &&
    Math.abs(current.mtimeMs - expectedMtime) > 1
  ) {
    throw new RpcError('files.changed_on_disk', 'The file changed on disk since it was read', {
      path,
      mtime: Math.round(current.mtimeMs),
    });
  }
  if (current === null) checkName(win32.basename(path));
  let bytes: Buffer;
  try {
    bytes = encodeText(text, encoding);
  } catch (error) {
    if (error instanceof UnencodableError) {
      throw new RpcError('files.unencodable', error.message, { path, encoding });
    }
    throw error;
  }
  const temp = win32.join(
    win32.dirname(path),
    `.${win32.basename(path)}.${randomBytes(4).toString('hex')}.tmp`,
  );
  try {
    const handle = await open(temp, 'wx');
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temp, path);
        break;
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        // Another program (an editor, a scanner) may hold the file for a moment.
        if (attempt < 4 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
          await delay(60 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw fsError(error, path);
  }
  return entryOf(path, await stat(path), false);
}

export async function createEntry(path: string, kind: 'file' | 'dir'): Promise<FileEntry> {
  checkName(win32.basename(path));
  try {
    if (kind === 'dir') await mkdir(path);
    else await writeFile(path, '', { flag: 'wx' });
    return entryOf(path, await lstat(path), false);
  } catch (error) {
    throw fsError(error, path);
  }
}

export async function renameEntry(from: string, to: string): Promise<FileEntry> {
  checkName(win32.basename(to));
  const source = await lstat(from).catch(() => null);
  if (source === null) throw notFound(from);
  const target = await lstat(to).catch(() => null);
  // A case-only rename finds the source itself at the target path.
  const sameFile = target !== null && target.ino === source.ino && target.dev === source.dev;
  if (target !== null && !sameFile) {
    throw new RpcError('files.exists', 'Something with this name already exists', { path: to });
  }
  try {
    await rename(from, to);
    return entryOf(to, await lstat(to), false);
  } catch (error) {
    throw fsError(error, to);
  }
}
