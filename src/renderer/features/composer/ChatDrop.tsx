import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { dragFromWindow, isFileDrag, watchWindowDrags } from './drop';
import { composerStrings } from './strings';
import type { ComposerHandle } from './types';

/** The element of a chat that takes the drop: the thread's stage, its conversation, dock and composer. */
const STAGE = '.th-stage';
/** The pill takes a drop on itself, text included (Composer.tsx): it is not taken twice. */
const PILL = '.composer-card';
/** What floats over the stage's end: the box, and what stands on it (a greeting, the chips). */
const DOCK = '.th-dock';
/** Less room than this over the dock and the pill stands in the middle of it all. */
const ROOM_MIN = 72;

export interface ChatDropProps {
  /** The composer of this chat: what is dropped goes into it. */
  readonly composer: RefObject<ComposerHandle | null>;
}

/**
 * The whole chat is the place to drop files, not only the composer. Drawn among the stage's
 * own children (its conversation), it makes the stage it stands in take files dragged from
 * outside the window and hands what is let go anywhere on it to `composer`. While they are over
 * it, one veil covers the stage under its header: what is behind is blurred and dimmed, a line
 * of the accent runs round it, and one pill in its middle says what a drop does (composer.css).
 * The veil is drawn into the stage itself, over its dock, so the composer is under it too. The
 * sidebar, the side panel and a page of the app's browser are not in the stage: they do what
 * they did.
 */
export function ChatDrop({ composer }: ChatDropProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [area, setArea] = useState<HTMLElement | null>(null);
  const [dropping, setDropping] = useState(false);

  useLayoutEffect(() => {
    setArea(anchor.current?.closest<HTMLElement>(STAGE) ?? null);
  }, []);

  useEffect(() => {
    watchWindowDrags();
    if (area === null) return;
    const accepts = (event: DragEvent): boolean =>
      event.dataTransfer !== null &&
      isFileDrag(event.dataTransfer.types, dragFromWindow()) &&
      composer.current?.canAttach() === true;
    const over = (event: DragEvent): void => {
      if (!accepts(event) || event.dataTransfer === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDropping(true);
    };
    // Gone to the window's edge (nothing beyond it) or to anything outside the stage.
    const leave = (event: DragEvent): void => {
      const to = event.relatedTarget;
      if (to instanceof Node && area.contains(to)) return;
      setDropping(false);
    };
    const drop = (event: DragEvent): void => {
      setDropping(false);
      const onPill = event.target instanceof Element && event.target.closest(PILL) !== null;
      if (onPill || event.defaultPrevented || !accepts(event) || event.dataTransfer === null) {
        return;
      }
      event.preventDefault();
      composer.current?.drop(event.dataTransfer);
    };
    area.addEventListener('dragenter', over);
    area.addEventListener('dragover', over);
    area.addEventListener('dragleave', leave);
    area.addEventListener('drop', drop);
    return () => {
      area.removeEventListener('dragenter', over);
      area.removeEventListener('dragover', over);
      area.removeEventListener('dragleave', leave);
      area.removeEventListener('drop', drop);
    };
  }, [area, composer]);

  // While the veil is up, whatever ends the drag takes it down at once, so a drag that only
  // crossed the window never leaves it standing.
  useEffect(() => {
    if (!dropping) return;
    const end = (): void => setDropping(false);
    // No pointer event reaches the page during a drag: the pointer that moves again, or presses,
    // means it is over, whatever end did not reach the page. A move of nothing is not the hand.
    const moved = (event: PointerEvent): void => {
      if (event.movementX !== 0 || event.movementY !== 0) end();
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') end();
    };
    window.addEventListener('drop', end, true);
    window.addEventListener('dragend', end, true);
    window.addEventListener('pointermove', moved, { capture: true, passive: true });
    window.addEventListener('pointerdown', end, { capture: true, passive: true });
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('drop', end, true);
      window.removeEventListener('dragend', end, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('pointerdown', end, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [dropping]);

  return (
    <>
      <span ref={anchor} hidden />
      {dropping && area !== null && createPortal(<DropVeil />, area)}
    </>
  );
}

/**
 * The veil over the stage, with its line and its pill. It takes the drag itself: a drop let go
 * on it reaches the stage like any other, and nothing beneath it (a floating card) can take the
 * drag away from the chat while it is up.
 */
function DropVeil() {
  const s = useStrings(composerStrings);
  const veil = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = veil.current;
    const dock = element?.parentElement?.querySelector(DOCK);
    if (element == null || dock == null) return;
    const room = dock.getBoundingClientRect().top - element.getBoundingClientRect().top;
    if (room >= ROOM_MIN) element.style.setProperty('--drop-room', `${Math.floor(room)}px`);
  }, []);
  return (
    <div ref={veil} className="composer-drop-veil" aria-hidden="true">
      <div className="composer-drop-pill">
        <Icon name="paperclip" size={16} />
        <span>{s.dropHere}</span>
      </div>
    </div>
  );
}
