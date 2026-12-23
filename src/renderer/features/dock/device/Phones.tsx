import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DeviceSpec, PhoneModel } from '../../../../shared/device';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { ChevronControl } from '../../../ui/ChevronControl';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { useBrowserTab } from '../../browser/views';
import { useMoving } from '../parts/moving';
import { Phone } from './Phone';
import { PhoneList } from './PhoneList';
import { type Room, standOf } from './stand';
import { deviceStrings } from './strings';

/** How long the room keeps its size before a page is told it (an opening panel, a dragged edge). */
const SETTLE_MS = 160;

export interface PhoneAt {
  readonly model: PhoneModel;
  /** The page of the device's own browser on it; null until it is open. */
  readonly pageId: string | null;
}

export interface PhonesProps {
  readonly phones: readonly PhoneAt[];
  /** The thread whose agent's pointer is shown over the pages. */
  readonly threadId: string;
  readonly url: string;
  readonly orientation: DeviceSpec['orientation'];
  readonly appearance: DeviceSpec['appearance'];
  readonly onModel: (at: number, id: string) => void;
  /** Takes one of the two away. */
  readonly onRemove: (at: number) => void;
  /** The phone at this place is on screen: it needs its page. */
  readonly onSeen: (at: number) => void;
}

/** One phone, or two: each under its own name, both whole in the room there is (`stand.ts`). */
export function Phones({
  phones,
  threadId,
  url,
  orientation,
  appearance,
  onModel,
  onRemove,
  onSeen,
}: PhonesProps) {
  const s = useStrings(deviceStrings);
  const area = useRef<HTMLDivElement>(null);
  const moving = useArriving(useMoving());
  const { room, steady } = useRoom(area, moving);
  const [chosen, setChosen] = useState(0);
  const front = Math.min(chosen, phones.length - 1);
  const first = phones[0]?.model;
  const second = phones[1]?.model;
  const stand = useMemo(() => {
    const models = [first, second].filter((model) => model !== undefined);
    return room === null ? null : standOf(models, orientation, room, front);
  }, [first, second, orientation, room, front]);
  const alone = stand?.way === 'one';

  const both = phones.length > 1;
  const settled = stand !== null;
  useEffect(() => {
    if (!settled) return;
    onSeen(front);
    if (both && !alone) onSeen(1 - front);
  }, [settled, both, alone, front, onSeen]);

  // Where one is shown at a time, the one the thread's agent works on comes in front.
  const hidden = alone ? (phones[1 - front]?.pageId ?? null) : null;
  const worked = useBrowserTab(hidden ?? 'none')?.agent ?? null;
  const acting = worked !== null && worked.action !== null;
  useEffect(() => {
    if (acting) setChosen(1 - front);
  }, [acting, front]);

  const other = phones[1 - front]?.model;
  return (
    <div ref={area} className="dv-phones" data-way={stand?.way ?? 'row'}>
      {phones.map((phone, at) => {
        if (alone && at !== front) return null;
        return (
          <div key={phone.pageId ?? `place-${at}`} className="dv-stage" data-phone={phone.model.id}>
            <div className="dv-head">
              <Menu
                align="center"
                trigger={<ChevronControl size={24} icon="smartphone" label={phone.model.name} />}
              >
                <PhoneList value={phone.model.id} onPick={(id) => onModel(at, id)} />
                {phones.length > 1 && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon="x" onSelect={() => onRemove(at)}>
                      {s.removePhone}
                    </MenuItem>
                  </>
                )}
              </Menu>
              {alone && other !== undefined && (
                <Button size={24} className="dv-other" onClick={() => setChosen(1 - front)}>
                  {other.name}
                </Button>
              )}
            </div>
            {phone.pageId === null || stand === null ? (
              <>
                <div className="dv-room" />
                <p className="dv-said" />
              </>
            ) : (
              <Phone
                pageId={phone.pageId}
                threadId={threadId}
                url={url}
                model={phone.model}
                orientation={orientation}
                appearance={appearance}
                scale={stand.scale}
                steady={steady}
                moving={moving}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A movement is over once the size it ended in has been read too: two pictures later. Until then
 * a phone is still its picture, or its page would be seen for a moment at the size it had.
 */
function useArriving(moving: boolean): boolean {
  const [arrived, setArrived] = useState(!moving);
  useEffect(() => {
    if (moving) {
      setArrived(false);
      return;
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setArrived(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [moving]);
  return moving || !arrived;
}

/**
 * The room the phones may take, what stands around each of them, and whether it keeps its size:
 * at once at the end of a movement, which has only one.
 */
function useRoom(
  area: RefObject<HTMLElement | null>,
  moving: boolean,
): { readonly room: Room | null; readonly steady: boolean } {
  const [room, setRoom] = useState<Room | null>(null);
  const [steady, setSteady] = useState(false);
  const moved = useRef(moving);
  moved.current = moving;
  useLayoutEffect(() => {
    const element = area.current;
    if (element === null) return;
    let timer = 0;
    let last = '';
    const read = (): void => {
      const style = getComputedStyle(element);
      const inside = (start: string, end: string): number =>
        Number.parseFloat(start) + Number.parseFloat(end);
      const width = Math.floor(element.clientWidth - inside(style.paddingLeft, style.paddingRight));
      const height = Math.floor(
        element.clientHeight - inside(style.paddingTop, style.paddingBottom),
      );
      const stage = element.querySelector<HTMLElement>('.dv-stage');
      const place = stage?.querySelector<HTMLElement>('.dv-room');
      const around =
        stage == null || place == null ? 0 : Math.ceil(stage.clientHeight - place.clientHeight);
      const next = { width, height, around, gap: Number.parseFloat(style.rowGap) || 0 };
      const key = `${width},${height},${around}`;
      if (key === last || width <= 0 || height <= 0) return;
      last = key;
      setRoom(next);
      window.clearTimeout(timer);
      setSteady(moved.current);
      if (!moved.current) timer = window.setTimeout(() => setSteady(true), SETTLE_MS);
    };
    const observer = new ResizeObserver(read);
    observer.observe(element);
    read();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [area]);
  return { room, steady };
}
