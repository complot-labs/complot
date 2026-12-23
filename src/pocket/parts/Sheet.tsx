import { type PointerEvent as Press, type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PUSH_MS, standOver } from '../nav';

interface SheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** What it is, for a screen reader. */
  readonly label: string;
  readonly children: ReactNode;
}

const FAR = 120;
const FAST = 0.5;

/**
 * A sheet from the foot of the screen. It goes away by a drag of its head, which it follows, by a
 * press beside it, or by the phone's own way back.
 */
export function Sheet({ open, onClose, label, children }: SheetProps) {
  const [there, setThere] = useState(open);
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    return standOver(() => close.current());
  }, [open]);

  useEffect(() => {
    if (open) {
      setThere(true);
      // Drawn once under the screen, then up from there.
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(() => setThere(false), PUSH_MS);
    return () => clearTimeout(timer);
  }, [open]);

  if (!there && !open) return null;
  // Over the whole page, wherever it was asked from: one sheet can open another.
  const page = document.querySelector('.pk');
  if (page === null) return null;

  const drag = (event: Press<HTMLElement>): void => {
    const sheet = panel.current;
    if (sheet === null) return;
    const head = event.currentTarget;
    const from = event.clientY;
    let last = { y: from, at: event.timeStamp };
    let speed = 0;
    head.setPointerCapture(event.pointerId);
    sheet.setAttribute('data-held', '');
    const onMove = (move: PointerEvent): void => {
      const passed = Math.max(1, move.timeStamp - last.at);
      speed = 0.6 * ((move.clientY - last.y) / passed) + 0.4 * speed;
      last = { y: move.clientY, at: move.timeStamp };
      const by = move.clientY - from;
      // Up there is nowhere to go: it gives a little and no more.
      sheet.style.translate = `0 ${by > 0 ? by : -Math.sqrt(-by)}px`;
    };
    const onUp = (up: PointerEvent): void => {
      head.removeEventListener('pointermove', onMove);
      head.removeEventListener('pointerup', onUp);
      head.removeEventListener('pointercancel', onUp);
      sheet.removeAttribute('data-held');
      void sheet.offsetWidth;
      sheet.style.translate = '';
      const held = up.timeStamp - last.at > 80;
      if (last.y - from > FAR || (!held && speed > FAST)) onClose();
    };
    head.addEventListener('pointermove', onMove);
    head.addEventListener('pointerup', onUp);
    head.addEventListener('pointercancel', onUp);
  };

  return createPortal(
    <div className="pk-over" data-shown={shown && open ? '' : undefined}>
      <button
        type="button"
        className="pk-veil"
        aria-label={label}
        tabIndex={-1}
        onClick={onClose}
      />
      <div ref={panel} className="pk-sheet" role="dialog" aria-modal="true" aria-label={label}>
        <div className="pk-grab" onPointerDown={drag} />
        {children}
      </div>
    </div>,
    page,
  );
}
