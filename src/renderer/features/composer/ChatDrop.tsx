import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { dragFromWindow, isFileDrag, watchWindowDrags } from './drop';
import { composerStrings } from './strings';
import type { ComposerHandle } from './types';

/** The element of a chat that takes the drop: the thread's stage, its conversation, dock and composer. */
const STAGE = '.th-stage';
/** The pill takes a drop on itself, text included (Composer.tsx): it is not taken twice. */
const PILL = '.composer-card';

export interface ChatDropProps {
  /** The composer of this chat: what is dropped goes into it. */
  readonly composer: RefObject<ComposerHandle | null>;
}

/**
 * The whole chat is the place to drop files, not only the composer. Drawn among the stage's
 * own children (its conversation), it makes the stage it stands in take files dragged from
 * outside the window and hands what is let go anywhere on it to `composer`. While they are over
 * it, the conversation steps back and one line over it says what a drop does, and the pill's
 * edge lights (composer.css). The sidebar, the side panel and a page of the app's browser are
 * not in the stage: they do what they did.
 */
export function ChatDrop({ composer }: ChatDropProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    watchWindowDrags();
    const area = anchor.current?.closest<HTMLElement>(STAGE);
    if (area === null || area === undefined) return;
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
    // Let go or given up anywhere else: the cue ends with the drag.
    const end = (): void => setDropping(false);
    area.addEventListener('dragenter', over);
    area.addEventListener('dragover', over);
    area.addEventListener('dragleave', leave);
    area.addEventListener('drop', drop);
    window.addEventListener('drop', end, true);
    window.addEventListener('dragend', end, true);
    return () => {
      area.removeEventListener('dragenter', over);
      area.removeEventListener('dragover', over);
      area.removeEventListener('dragleave', leave);
      area.removeEventListener('drop', drop);
      window.removeEventListener('drop', end, true);
      window.removeEventListener('dragend', end, true);
      area.removeAttribute('data-chat-drop');
    };
  }, [composer]);

  // The stage says it, so the conversation and the pill under it can answer (composer.css).
  useLayoutEffect(() => {
    anchor.current?.closest(STAGE)?.toggleAttribute('data-chat-drop', dropping);
  }, [dropping]);

  return (
    <>
      <span ref={anchor} hidden />
      {dropping && <DropCue />}
    </>
  );
}

/**
 * The line over the conversation, centred in what the dock leaves of it: above the pill of a
 * begun thread, above the greeting of a new one. Measured once, when the drag comes in.
 */
function DropCue() {
  const s = useStrings(composerStrings);
  const cue = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = cue.current;
    const body = element?.parentElement;
    const dock = element?.closest(STAGE)?.querySelector(':scope > .th-dock');
    if (element === null || element === undefined || body == null || dock == null) return;
    const clear = body.getBoundingClientRect().bottom - dock.getBoundingClientRect().top;
    element.style.setProperty('--drop-clear', `${Math.max(0, Math.round(clear))}px`);
  }, []);
  return (
    <div ref={cue} className="composer-drop-cue" aria-hidden="true">
      <Icon name="paperclip" size={16} />
      <span>{s.dropHere}</span>
    </div>
  );
}
