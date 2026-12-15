import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * One's own background picture: the app keeps its own copy in its data folder, so the
 * original can move or go. The page decodes the chosen file, scales it and makes it a JPEG;
 * main only checks that what it is handed looks like one and is not too large, and writes it.
 * Main never decodes it.
 */

/** The most a kept picture may weigh. A 3840 px JPEG is far less. */
export const PICTURE_MAX_BYTES = 24 * 1024 * 1024;

export function picturePath(dataDir: string): string {
  return join(dataDir, 'backdrop', 'picture.jpg');
}

/** True for bytes that start and end as a JPEG does and fit the limit. */
export function looksLikeJpeg(bytes: unknown): bytes is Uint8Array {
  if (!(bytes instanceof Uint8Array)) return false;
  if (bytes.length < 4 || bytes.length > PICTURE_MAX_BYTES) return false;
  return (
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  );
}

/** Writes the copy in one step (a reader never sees half of it) and answers a new stamp. */
export async function keepPicture(dataDir: string, bytes: Uint8Array): Promise<string> {
  const target = picturePath(dataDir);
  await mkdir(dirname(target), { recursive: true });
  const partial = `${target}.partial`;
  await writeFile(partial, bytes);
  await rename(partial, target);
  return Date.now().toString(36);
}

export async function readPicture(dataDir: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(picturePath(dataDir)));
  } catch {
    return null;
  }
}

export async function removePicture(dataDir: string): Promise<void> {
  await rm(picturePath(dataDir), { force: true });
}
