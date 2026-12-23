/**
 * The pictures, clips and sounds of a conversation, each over the whole screen: two fingers make it
 * larger, a double press too, a drag to the side goes to the next one, a drag down puts it away.
 * The build puts this module in the place of the window's viewer
 * (`renderer/features/thread/media/Viewer.tsx`), which has buttons for all of it.
 */
import { type PointerEvent as Press, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useThread } from '../../renderer/features/thread/context';
import { sameKey } from '../../renderer/features/thread/media/derive';
import { mediaStrings } from '../../renderer/features/thread/media/strings';
import type { MediaViewerProps, ViewerEntry } from '../../renderer/features/thread/media/Viewer';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { standOver } from '../nav';

export type { MediaViewerProps, ViewerEntry } from '../../renderer/features/thread/media/Viewer';

const MOST = 6;
const DOUBLE_MS = 280;
const DOUBLE_SCALE = 2.5;
/** A finger that moved less than this pressed. */
const PRESS_PX = 8;
const AWAY_PX = 110;
const NEXT_PX = 70;

export interface Place {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}
interface Point {
  readonly x: number;
  readonly y: number;
}
const WHOLE: Place = { scale: 1, x: 0, y: 0 };

/** Where a picture stands after two fingers moved: what was between them stays between them. */
export function pinched(from: Place, start: Point, now: Point, by: number): Place {
  const scale = Math.min(MOST, Math.max(1, from.scale * by));
  const k = scale / from.scale;
  return { scale, x: now.x - (start.x - from.x) * k, y: now.y - (start.y - from.y) * k };
}

export function MediaViewer({ entries, current, onCurrent, onClose }: MediaViewerProps) {
  const m = useStrings(mediaStrings);
  const { actions } = useThread();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => standOver(() => close.current()), []);
  const at = Math.max(
    0,
    entries.findIndex((entry) => sameKey(entry.path) === sameKey(current)),
  );
  const entry = entries[at] as ViewerEntry;
  const page = document.querySelector('.pk');
  if (page === null) return null;
  const source = entry.src ?? actions.mediaSrc?.(entry.path, null);
  const go = (by: number): boolean => {
    const next = entries[at + by];
    if (next !== undefined) onCurrent(next.path);
    return next !== undefined;
  };
  return createPortal(
    <div className="pk-viewer" role="dialog" aria-modal="true" aria-label={entry.name}>
      {entry.kind === 'image' ? (
        <Picture key={entry.path} src={source} name={entry.name} onNext={go} onClose={onClose} />
      ) : (
        <div className="pk-viewer-room">
          {/* biome-ignore lint/a11y/useMediaCaption: a clip of the person's own work has none */}
          <video key={entry.path} src={source} controls autoPlay playsInline />
        </div>
      )}
      <button type="button" className="pk-viewer-close" aria-label={m.close} onClick={onClose}>
        <Icon name="x" size={20} />
      </button>
      {entries.length > 1 && <p className="pk-viewer-at">{m.position(at + 1, entries.length)}</p>}
    </div>,
    page,
  );
}

interface PictureProps {
  readonly src: string | undefined;
  readonly name: string;
  /** Goes that many pictures on; false: there is none. */
  readonly onNext: (by: number) => boolean;
  readonly onClose: () => void;
}

function Picture({ src, name, onNext, onClose }: PictureProps) {
  const box = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const hand = useRef({
    place: WHOLE,
    from: WHOLE,
    fingers: new Map<number, Point>(),
    start: { x: 0, y: 0, apart: 0 },
    moved: false,
    tapped: Number.NEGATIVE_INFINITY,
  });

  const put = (place: Place, settles = false): void => {
    hand.current.place = place;
    const element = image.current;
    if (element === null) return;
    element.toggleAttribute('data-settles', settles);
    element.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.scale})`;
  };
  /** From the middle of the screen, as a place is written. */
  const fromMiddle = (point: Point): Point => ({
    x: point.x - (box.current?.clientWidth ?? 0) / 2,
    y: point.y - (box.current?.clientHeight ?? 0) / 2,
  });
  /** The middle of the fingers, and how far apart they are. */
  const middle = (): Point & { readonly apart: number } => {
    const [a, b] = [...hand.current.fingers.values()];
    if (a === undefined) return { x: 0, y: 0, apart: 0 };
    if (b === undefined) return { ...fromMiddle(a), apart: 0 };
    return {
      ...fromMiddle({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
      apart: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };
  const begin = (): void => {
    hand.current.from = hand.current.place;
    hand.current.start = middle();
  };

  const down = (event: Press): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const now = hand.current;
    now.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (now.fingers.size === 1) now.moved = false;
    begin();
  };
  const move = (event: Press): void => {
    const now = hand.current;
    if (!now.fingers.has(event.pointerId)) return;
    now.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const at = middle();
    const x = at.x - now.start.x;
    const y = at.y - now.start.y;
    if (now.fingers.size > 1 || Math.hypot(x, y) > PRESS_PX) now.moved = true;
    if (now.fingers.size > 1) {
      put(pinched(now.from, now.start, at, at.apart / Math.max(1, now.start.apart)));
    } else if (now.from.scale > 1) put({ ...now.from, x: now.from.x + x, y: now.from.y + y });
    else if (Math.abs(x) > Math.abs(y)) put({ scale: 1, x, y: 0 });
    else put({ scale: 1, x: 0, y: Math.max(0, y) });
  };
  const up = (event: Press): void => {
    const now = hand.current;
    now.fingers.delete(event.pointerId);
    if (now.fingers.size > 0) {
      begin();
      return;
    }
    const { place } = now;
    if (!now.moved) {
      const again = event.timeStamp - now.tapped < DOUBLE_MS;
      now.tapped = again ? Number.NEGATIVE_INFINITY : event.timeStamp;
      const at = fromMiddle({ x: event.clientX, y: event.clientY });
      if (again) put(place.scale > 1 ? WHOLE : pinched(WHOLE, at, at, DOUBLE_SCALE), true);
      return;
    }
    if (place.scale > 1) {
      // Its edges never come in past the middle of the screen.
      const element = image.current;
      const held = (value: number, side: number): number => {
        const most = (side * (place.scale - 1)) / 2;
        return Math.min(most, Math.max(-most, value));
      };
      put(
        {
          scale: place.scale,
          x: held(place.x, element?.clientWidth ?? 0),
          y: held(place.y, element?.clientHeight ?? 0),
        },
        true,
      );
      return;
    }
    const goes = event.type === 'pointerup';
    if (goes && place.y > AWAY_PX) onClose();
    else if (!(goes && Math.abs(place.x) > NEXT_PX && onNext(place.x < 0 ? 1 : -1))) {
      put(WHOLE, true);
    }
  };

  return (
    <div
      ref={box}
      className="pk-viewer-room"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <img ref={image} src={src} alt={name} draggable={false} />
    </div>
  );
}
