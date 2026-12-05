export type Rgb = readonly [number, number, number];

let probe: CanvasRenderingContext2D | null | undefined;
const known = new Map<string, Rgb>();

/** Any CSS color to numbers, through a one-pixel canvas. */
export function toRgb(css: string): Rgb {
  const seen = known.get(css);
  if (seen !== undefined) return seen;
  if (probe === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    probe = canvas.getContext('2d', { willReadFrequently: true });
  }
  let color: Rgb = [128, 128, 128];
  if (probe) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [red = 128, green = 128, blue = 128] = probe.getImageData(0, 0, 1, 1).data;
    color = [red, green, blue];
  }
  if (known.size > 256) known.clear();
  known.set(css, color);
  return color;
}

export function sameRgb(a: Rgb | undefined, b: Rgb | undefined): boolean {
  return a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}
