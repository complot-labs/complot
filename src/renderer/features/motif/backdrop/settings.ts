import { useMemo } from 'react';
import { setSetting, useSetting } from '../../../lib/settings';
import type { BackdropProps } from './Backdrop';
import { decodePicture, encodePicture, OWN_PICTURE_SIDE } from './pictures';
import type { LuminanceMap } from './scene';

/**
 * The backdrop as the person set it in Appearance, ready to spread on
 * `<Backdrop>`: `<Backdrop {...useBackdropSettings()} clearZones={…} />`.
 */
export function useBackdropSettings(): Required<
  Pick<BackdropProps, 'variant' | 'intensity' | 'dotSize' | 'color' | 'picture'>
> {
  const variant = useSetting('appearance.backdrop');
  const intensity = useSetting('appearance.backdropIntensity');
  const dotSize = useSetting('appearance.backdropDotSize');
  const color = useSetting('appearance.backdropColor');
  const chosen = useSetting('appearance.backdropPicture');
  const own = useSetting('appearance.backdropOwnPicture');
  const picture = useMemo(() => {
    if (chosen !== 'own') return chosen;
    // Without a picture of their own yet, the first bundled one stands in.
    return decodePicture(own) ?? 'peaks';
  }, [chosen, own]);
  return { variant, intensity, dotSize, color, picture };
}

/**
 * Reduces an image file to a small map of brightness: the only thing the
 * backdrop keeps of it. Rejects when the file is not an image the browser can read.
 */
export async function reducePicture(file: Blob): Promise<LuminanceMap> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, OWN_PICTURE_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) throw new Error('no canvas to reduce the picture on');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const map = new Uint8Array(width * height);
    for (let index = 0; index < map.length; index++) {
      const at = index * 4;
      const alpha = (data[at + 3] ?? 255) / 255;
      // Brightness as the eye weighs it; what is transparent counts as dark.
      const tone =
        0.2126 * (data[at] ?? 0) + 0.7152 * (data[at + 1] ?? 0) + 0.0722 * (data[at + 2] ?? 0);
      map[index] = Math.round(tone * alpha);
    }
    return { width, height, data: map };
  } finally {
    bitmap.close();
  }
}

/** Makes an image file the person chose their backdrop picture. The file itself is not kept. */
export async function chooseOwnPicture(file: Blob): Promise<void> {
  const map = await reducePicture(file);
  await setSetting('appearance.backdropOwnPicture', encodePicture(map));
  await setSetting('appearance.backdropPicture', 'own');
}
