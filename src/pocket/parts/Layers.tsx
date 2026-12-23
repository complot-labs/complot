import { type PointerEvent as Press, type ReactNode, useEffect, useRef } from 'react';
import { back, type Screen, useNav } from '../nav';

interface LayersProps {
  readonly tabs: ReactNode;
  readonly draw: (screen: Screen) => ReactNode;
}

/** Past this share of the screen, or this fast (in px a ms), a drag from the edge goes back. */
const FAR = 0.35;
const FAST = 0.45;
/** A finger that moved less than this pressed what is under the edge. */
const PRESS_PX = 6;
/** How far the screen under moves with the one over it. */
const UNDER = 0.28;

/**
 * The screens, one over the other: a new one comes from the right over the last, and goes back by
 * its arrow, by the phone's own way, or by a drag from the left edge, which it follows.
 */
export function Layers({ tabs, draw }: LayersProps) {
  const { stack, leaving, still } = useNav();
  const stage = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);

  // The phone's browser has a way back of its own on the same edge: here the page's is the one.
  const deep = stack.length > 0;
  useEffect(() => {
    const strip = edge.current;
    if (strip === null || !deep) return;
    const mine = (event: TouchEvent): void => event.preventDefault();
    strip.addEventListener('touchstart', mine, { passive: false });
    return () => strip.removeEventListener('touchstart', mine);
  }, [deep]);

  const drag = (event: Press<HTMLElement>): void => {
    const layers = stage.current?.querySelectorAll<HTMLElement>(':scope > .pk-layer');
    const top = layers?.[layers.length - 1];
    const under = layers?.[layers.length - 2];
    if (top === undefined || under === undefined || top.dataset.out !== undefined) return;
    const strip = event.currentTarget;
    const from = event.clientX;
    const wide = top.getBoundingClientRect().width;
    const box = stage.current;
    let last = { x: from, at: event.timeStamp };
    let speed = 0;
    let moved = false;
    strip.setPointerCapture(event.pointerId);
    const put = (share: number): void => {
      top.style.translate = `${share * 100}% 0`;
      under.style.translate = `${(share - 1) * UNDER * 100}% 0`;
      under.style.setProperty('--pk-shade', String(1 - share));
    };
    const onMove = (move: PointerEvent): void => {
      if (!moved && Math.abs(move.clientX - from) < PRESS_PX) return;
      if (!moved) box?.setAttribute('data-dragged', '');
      moved = true;
      const passed = Math.max(1, move.timeStamp - last.at);
      speed = 0.6 * ((move.clientX - last.x) / passed) + 0.4 * speed;
      last = { x: move.clientX, at: move.timeStamp };
      put(Math.min(1, Math.max(0, (move.clientX - from) / wide)));
    };
    const onUp = (up: PointerEvent): void => {
      strip.removeEventListener('pointermove', onMove);
      strip.removeEventListener('pointerup', onUp);
      strip.removeEventListener('pointercancel', onUp);
      if (!moved) {
        if (up.type === 'pointerup') pressUnder(strip, up);
        return;
      }
      const far = last.x - from;
      const held = up.timeStamp - last.at > 80;
      box?.removeAttribute('data-dragged');
      // From where the finger left them, to where they go.
      for (const layer of [top, under]) {
        void layer.offsetWidth;
        layer.style.translate = '';
        layer.style.removeProperty('--pk-shade');
      }
      if (far > wide * FAR || (!held && speed > FAST)) back();
    };
    strip.addEventListener('pointermove', onMove);
    strip.addEventListener('pointerup', onUp);
    strip.addEventListener('pointercancel', onUp);
  };

  const all: readonly { readonly key: string; readonly screen: Screen; readonly out: boolean }[] = [
    ...stack.map((screen, index) => ({
      key: `${index} ${screen.at} ${screen.id}`,
      screen,
      out: false,
    })),
    ...(leaving === null
      ? []
      : [{ key: `${stack.length} ${leaving.at} ${leaving.id}`, screen: leaving, out: true }]),
  ];

  return (
    <div ref={stage} className="pk-stage" data-still={still ? '' : undefined}>
      <div className="pk-layer" data-first="" data-under={deep ? '' : undefined} inert={deep}>
        {tabs}
      </div>
      {all.map(({ key, screen, out }, index) => {
        const under = !out && index < stack.length - 1;
        return (
          <div
            key={key}
            className="pk-layer"
            data-under={under ? '' : undefined}
            data-out={out ? '' : undefined}
            inert={under || out}
          >
            {draw(screen)}
          </div>
        );
      })}
      {deep && <div ref={edge} className="pk-edge" onPointerDown={drag} aria-hidden="true" />}
    </div>
  );
}

/** A press on the edge belongs to what is under it (the arrow back reaches it). */
function pressUnder(strip: HTMLElement, up: PointerEvent): void {
  strip.style.pointerEvents = 'none';
  const under = document.elementFromPoint(up.clientX, up.clientY);
  strip.style.pointerEvents = '';
  const button = under?.closest<HTMLElement>('button, a, [role="button"]');
  if (button != null) button.click();
  // What is pressed by its place, as a page under glass is, needs to hear where.
  else {
    under?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: up.clientX, clientY: up.clientY }),
    );
  }
}
