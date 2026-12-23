/**
 * Pictures for a message, from the phone's camera or its library. A photo of today is several
 * megabytes and no tool reads that much of it: it is made smaller here, before it travels.
 */
import type { Attachment } from '../../shared/sessions';
import { road } from '../road/road';

/** The longest side a picture is sent with. */
const LONGEST = 2048;
const QUALITY = 0.85;
/** Under this it travels as it is. */
const SMALL_BYTES = 600_000;
/** What any tool takes as it is; the rest (HEIC and the like) is drawn again. */
const PLAIN = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const MOST = 8;

export interface Picture {
  readonly id: string;
  /** What the box shows meanwhile. */
  readonly preview: string;
  readonly name: string;
  readonly state: 'sending' | 'ready' | 'failed';
  /** Where the computer keeps it, once it has it. */
  readonly path: string | null;
}

/** The size it is drawn again in; null: it is small enough as it is. */
export function fitted(
  width: number,
  height: number,
  longest = LONGEST,
): { readonly width: number; readonly height: number } | null {
  const most = Math.max(width, height);
  if (most <= longest) return null;
  const scale = longest / most;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

async function smaller(file: File): Promise<Blob> {
  if (file.size <= SMALL_BYTES && PLAIN.has(file.type)) return file;
  if (file.type === 'image/gif') return file;
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const size = fitted(bitmap.width, bitmap.height) ?? {
    width: bitmap.width,
    height: bitmap.height,
  };
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) return file;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  const drawn = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, 'image/jpeg', QUALITY),
  );
  // The picture's own memory is given back at once: a phone has little.
  canvas.width = 0;
  return drawn ?? file;
}

export async function sendPicture(file: File): Promise<{ path: string; name: string }> {
  const name = file.name === '' ? 'picture.jpg' : file.name;
  const picture = await smaller(file);
  return road.sendPicture(
    picture,
    picture === file ? name : name.replace(/\.[^.]+$/, '').concat('.jpg'),
  );
}

export const asAttachments = (pictures: readonly Picture[]): Attachment[] =>
  pictures.flatMap(({ path, name }) =>
    path === null ? [] : [{ kind: 'image' as const, path, name }],
  );
