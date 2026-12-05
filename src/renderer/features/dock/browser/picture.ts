import { type Area, cropOf, type Size } from './capture';

/**
 * Cuts an area out of the page's still image and returns it as a PNG data
 * URL. The image shows exactly the page box (`box`, in CSS pixels) at the
 * screen's own scale; `area: null` keeps the whole page. The canvas lives
 * only for the cut.
 */
export async function cropToPng(dataUrl: string, area: Area | null, box: Size): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const part = cropOf(area, box, { width: image.naturalWidth, height: image.naturalHeight });
  const canvas = document.createElement('canvas');
  canvas.width = part.width;
  canvas.height = part.height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('No drawing surface for the picture');
  context.drawImage(image, part.x, part.y, part.width, part.height, 0, 0, part.width, part.height);
  const png = canvas.toDataURL('image/png');
  // Let go of the pixels at once instead of waiting for the collector.
  canvas.width = 0;
  canvas.height = 0;
  return png;
}
