/** Where a page's picture stands on the phone, and where a finger on it is on the page. */

export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface Point {
  readonly x: number;
  readonly y: number;
}
/** Of the picture's top left corner in its room, and how many times the phone's width it is wide. */
export interface Place {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** The whole width of the page, from its top. */
export const FIT: Place = { scale: 1, x: 0, y: 0 };
export const MOST = 6;
/** Text of a computer's page reads at this size. */
export const CLOSE = 2.4;

const within = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** The picture's height where its width is the room's. */
export const tallOf = (page: Size, room: Size): number => (room.width * page.height) / page.width;

/** No side of the picture comes in past the side of its room; a short one stays at the top. */
export function held(place: Place, page: Size, room: Size): Place {
  const scale = within(place.scale, 1, MOST);
  return {
    scale,
    x: within(place.x, room.width - room.width * scale, 0),
    y: within(place.y, Math.min(0, room.height - tallOf(page, room) * scale), 0),
  };
}

/** One finger moved by that much: the picture goes with it, and what it could not go is left over. */
export function dragged(
  from: Place,
  by: Point,
  page: Size,
  room: Size,
): { readonly place: Place; readonly left: Point } {
  const wanted = { ...from, x: from.x + by.x, y: from.y + by.y };
  const place = held(wanted, page, room);
  return { place, left: { x: wanted.x - place.x, y: wanted.y - place.y } };
}

/** That point of the page in the middle of what is seen, so large. */
export function aimed(at: Point, scale: number, page: Size, room: Size): Place {
  const unit = (room.width / page.width) * scale;
  return held(
    { scale, x: room.width / 2 - at.x * unit, y: room.height / 2 - at.y * unit },
    page,
    room,
  );
}

/** A finger in the room, on the page; null: beside it. */
export function pointOf(finger: Point, place: Place, page: Size, room: Size): Point | null {
  const unit = (room.width / page.width) * place.scale;
  const x = Math.floor((finger.x - place.x) / unit);
  const y = Math.floor((finger.y - place.y) / unit);
  return x < 0 || y < 0 || x >= page.width || y >= page.height ? null : { x, y };
}

/**
 * How wide a picture to ask for: two dots of the phone for each of its points, more as the person
 * looks closer. In steps, so that a finger that trembles does not ask again.
 */
export function widthFor(
  room: number,
  scale: number,
  dots: number,
  least: number,
  most: number,
): number {
  const wide = room * Math.min(2, Math.max(1, dots)) * scale;
  return within(Math.ceil(wide / 80) * 80, least, most);
}
