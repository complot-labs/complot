/** The longest side a picture is sent with. */
const LONGEST = 2048;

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
