import { fitScale, type Orientation, type PhoneModel } from '../../../../shared/device';

/**
 * How one phone or two stand in the room there is. Every phone is seen whole, and two of them at
 * one scale: what is larger on one is larger in the hand. Side by side or one above the other,
 * whichever shows them larger; where neither can be read, one at a time.
 */

export interface Room {
  readonly width: number;
  readonly height: number;
  /** What stands over and under each phone (its name, its note), in height. */
  readonly around: number;
  /** Between the two. */
  readonly gap: number;
}

export type Way = 'row' | 'column' | 'one';

export interface Stand {
  readonly way: Way;
  readonly scale: number;
}

/** Under this scale an app's own text (16 px on the phone) is not text any more: 7 px. */
export const READABLE = 0.45;

export function standOf(
  models: readonly PhoneModel[],
  orientation: Orientation,
  room: Room,
  /** The one in front when they are shown one at a time. */
  front: number,
): Stand {
  const largest = (list: readonly PhoneModel[], width: number, height: number): number =>
    Math.min(...list.map((model) => fitScale(model, orientation, width, height)));
  const whole = (list: readonly PhoneModel[]): number =>
    largest(list, room.width, room.height - room.around);
  if (models.length < 2) return { way: 'row', scale: whole(models) };

  const row = largest(models, (room.width - room.gap) / 2, room.height - room.around);
  const column = largest(models, room.width, (room.height - room.gap) / 2 - room.around);
  const both = Math.max(row, column);
  if (both < READABLE) {
    const alone = whole([models[front] ?? (models[0] as PhoneModel)]);
    // A room too small for one as well keeps both.
    if (alone > both * 1.15) return { way: 'one', scale: alone };
  }
  return { way: column > row ? 'column' : 'row', scale: both };
}
