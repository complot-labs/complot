/**
 * One picture of an agent's page on its way to a phone: a message of bytes on the socket that
 * carries everything else as text. Two bytes say how long its head is, the head says what the
 * picture is of, and the rest is the JPEG as the browser made it.
 */

export interface FrameHead {
  /** Said back (`seen`) once it was drawn: the next one leaves only then. */
  readonly frame: number;
  readonly tabId: string;
  /** The part of the page it shows, in the page's own pixels: what an act's `x` and `y` are in. */
  readonly width: number;
  readonly height: number;
}

const HEAD_MAX = 512;

export function packFrame(head: FrameHead, picture: Uint8Array): Uint8Array {
  const words = new TextEncoder().encode(JSON.stringify(head));
  if (words.length > HEAD_MAX) throw new Error('The head of a picture is too long');
  const out = new Uint8Array(2 + words.length + picture.length);
  new DataView(out.buffer).setUint16(0, words.length);
  out.set(words, 2);
  out.set(picture, 2 + words.length);
  return out;
}

export function readFrame(
  bytes: ArrayBuffer,
): { readonly head: FrameHead; readonly picture: Uint8Array<ArrayBuffer> } | null {
  if (bytes.byteLength < 2) return null;
  const length = new DataView(bytes).getUint16(0);
  if (length > HEAD_MAX || bytes.byteLength <= 2 + length) return null;
  try {
    const head = JSON.parse(
      new TextDecoder().decode(new Uint8Array(bytes, 2, length)),
    ) as FrameHead;
    const size = (value: unknown): boolean => typeof value === 'number' && value > 0;
    if (typeof head.tabId !== 'string' || !Number.isInteger(head.frame)) return null;
    if (!size(head.width) || !size(head.height)) return null;
    return { head, picture: new Uint8Array(bytes, 2 + length) };
  } catch {
    return null;
  }
}
