import { useEffect, useState } from 'react';
import { bridge } from '../../../lib/bridge';
import { setSetting } from '../../../lib/settings';

/**
 * One's own background picture. The page decodes the chosen file, scales it to fit a 4K
 * screen and makes it a JPEG; the app keeps that copy in its data folder (main writes it), so
 * the original can move or go. The background and the settings preview share one URL of it.
 */

/** The longest side of the kept copy: a 4K screen's, so it never costs more than one. */
export const PICTURE_SIDE = 3840;

/** Decodes a picture file, scales it to fit and makes it a JPEG. Throws when it is no picture. */
export async function pictureJpeg(file: Blob): Promise<Uint8Array> {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, PICTURE_SIDE / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('No canvas to draw the picture on');
    context.drawImage(image, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    image.close();
  }
}

/** Keeps a chosen file as the background and shows it. Throws when it is no picture. */
export async function choosePicture(file: Blob): Promise<void> {
  const stamp = await bridge.backdrop.keep(await pictureJpeg(file));
  if (stamp === null) throw new Error('The picture was not kept');
  await setSetting('appearance.backdropPictureStamp', stamp);
  await setSetting('appearance.backdropKind', 'picture');
}

/** Goes back to the glow and lets the kept copy go. */
export async function forgetPicture(): Promise<void> {
  await setSetting('appearance.backdropKind', 'glow');
  await setSetting('appearance.backdropPictureStamp', '');
  await bridge.backdrop.remove();
}

let loaded: { readonly stamp: string; readonly url: Promise<string | undefined> } | undefined;

function urlFor(stamp: string): Promise<string | undefined> {
  if (loaded?.stamp === stamp) return loaded.url;
  const previous = loaded;
  const url = bridge.backdrop
    .read()
    .then((bytes) =>
      bytes === null
        ? undefined
        : URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' })),
    )
    .catch(() => undefined);
  loaded = { stamp, url };
  void previous?.url.then((old) => {
    if (old !== undefined) URL.revokeObjectURL(old);
  });
  return url;
}

/** The URL of the kept picture with this stamp; undefined while it loads or when there is none. */
export function usePictureUrl(stamp: string): string | undefined {
  const [found, setFound] = useState<{ readonly stamp: string; readonly url?: string }>();
  useEffect(() => {
    if (stamp === '') return;
    let live = true;
    void urlFor(stamp).then((url) => {
      if (live) setFound(url === undefined ? { stamp } : { stamp, url });
    });
    return () => {
      live = false;
    };
  }, [stamp]);
  return stamp !== '' && found?.stamp === stamp ? found.url : undefined;
}
