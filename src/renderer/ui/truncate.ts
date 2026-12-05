const SLASH = '/';
const BACKSLASH = String.fromCharCode(92);

/**
 * Where to cut a long value so both ends stay readable: the head gets the
 * ellipsis, the tail is always shown whole. A path keeps its last segment
 * when that is short enough; anything else keeps its last `keep` characters.
 */
export function splitMiddle(text: string, keep = 12): readonly [head: string, tail: string] {
  if (text.length <= keep * 2) return [text, ''];
  const cut = Math.max(text.lastIndexOf(SLASH), text.lastIndexOf(BACKSLASH));
  if (cut > 0 && text.length - cut <= keep * 2) {
    return [text.slice(0, cut), text.slice(cut)];
  }
  return [text.slice(0, -keep), text.slice(-keep)];
}
