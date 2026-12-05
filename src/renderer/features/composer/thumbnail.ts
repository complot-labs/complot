import { MAX_THUMB } from './editor/draft';

/** The longest edge of a thumbnail: enough for the chip and for its preview. */
const EDGES = [240, 160, 96] as const;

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
    for (const edge of EDGES) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (context === null) return null;
      context.drawImage(bitmap, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 });
      const url = await dataUrl(blob);
      if (url !== null && url.length <= MAX_THUMB) return url;
    }
    return null;
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

function dataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}
