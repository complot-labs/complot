import { MAX_THUMB } from './editor/draft';

/** The longest edge of a thumbnail: enough for the chip and for its preview. */
const EDGES = [240, 160, 96] as const;
/** How long a clip may take to show a frame before the chip settles for a glyph. */
const FRAME_WAIT_MS = 4000;

/**
 * A small `data:` picture of an image, kept inside the chip so a saved draft
 * still shows it. `null` when the picture cannot be read: the chip then shows
 * a glyph, and the attachment itself is not affected.
 */
export async function makeThumbnail(image: Blob): Promise<string | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(image);
  } catch {
    return null;
  }
  try {
    return await shrink(bitmap, bitmap.width, bitmap.height);
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

/** What the chip of a clip shows: a frame and its length; `null` for what could not be read. */
export interface ClipPreview {
  readonly thumb: string | null;
  readonly seconds: number | null;
}

/**
 * A frame of a clip, a little way in (the very first is often black), and
 * its length. The clip is read from the file itself, only as far as that
 * frame; nothing of it is kept but the small picture.
 */
export async function makeClipPreview(clip: Blob): Promise<ClipPreview> {
  const none: ClipPreview = { thumb: null, seconds: null };
  if (typeof document === 'undefined') return none;
  const url = URL.createObjectURL(clip);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  try {
    if (!(await when(video, 'loadeddata', () => video.setAttribute('src', url)))) return none;
    const seconds = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const at = seconds === null ? 0 : Math.min(1, seconds / 4);
    if (at > 0) {
      await when(video, 'seeked', () => {
        video.currentTime = at;
      });
    }
    const thumb =
      video.videoWidth > 0 ? await shrink(video, video.videoWidth, video.videoHeight) : null;
    return { thumb, seconds };
  } catch {
    return none;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Runs `start` and waits for `event`; false on an error or when it takes too long. */
function when(video: HTMLVideoElement, event: string, start: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener('error', onError);
      resolve(ok);
    };
    const onEvent = (): void => done(true);
    const onError = (): void => done(false);
    const timer = setTimeout(() => done(false), FRAME_WAIT_MS);
    video.addEventListener(event, onEvent);
    video.addEventListener('error', onError);
    start();
  });
}

/** The source drawn at the first edge whose picture fits a chip. */
async function shrink(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
): Promise<string | null> {
  for (const edge of EDGES) {
    const scale = Math.min(1, edge / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(source, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 });
    const url = await dataUrl(blob);
    if (url !== null && url.length <= MAX_THUMB) return url;
  }
  return null;
}

function dataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}
