/**
 * The geometry of "Add screenshot to message": a drag over the page, in CSS
 * pixels of the page box, becomes the part of the still image to keep, in the
 * image's own (device) pixels.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Area extends Point, Size {}

/** A drag shorter than this on either side is a press, not an area. */
export const MIN_DRAG = 8;

const clamp = (value: number, max: number): number => Math.max(0, Math.min(max, value));

/** The rectangle between where a drag started and where it is, kept inside the page box. */
export function dragArea(start: Point, end: Point, box: Size): Area {
  const x0 = clamp(Math.min(start.x, end.x), box.width);
  const x1 = clamp(Math.max(start.x, end.x), box.width);
  const y0 = clamp(Math.min(start.y, end.y), box.height);
  const y1 = clamp(Math.max(start.y, end.y), box.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Whether a drag chose something. */
export function isArea(area: Area): boolean {
  return area.width >= MIN_DRAG && area.height >= MIN_DRAG;
}

/**
 * The part of the image an area of the page box stands for. `area: null` is
 * the whole page. The image shows exactly the box, at whatever scale the
 * screen has, so each axis scales by its own ratio.
 */
export function cropOf(area: Area | null, box: Size, image: Size): Area {
  const whole: Area = { x: 0, y: 0, width: image.width, height: image.height };
  if (area === null || !(box.width > 0) || !(box.height > 0)) return whole;
  const kx = image.width / box.width;
  const ky = image.height / box.height;
  const left = clamp(Math.round(area.x * kx), image.width);
  const top = clamp(Math.round(area.y * ky), image.height);
  const right = clamp(Math.round((area.x + area.width) * kx), image.width);
  const bottom = clamp(Math.round((area.y + area.height) * ky), image.height);
  if (right - left < 1 || bottom - top < 1) return whole;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The name a captured picture takes: the page's, cut to what a file name carries. */
export function captureName(pageName: string): string {
  const name = pageName.replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  return name === '' ? 'page' : name;
}
