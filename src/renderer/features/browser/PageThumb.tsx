import { useEffect, useId, useRef, useState } from 'react';
import { type PointerState, pointerAfter } from '../../../shared/layer';
import { AgentPointer, restIn, useJustActed } from '../../layer/Pointer';
import { useWindowVisibility } from '../../lib/visibility';
import { views } from './views';

/** Waits this long after a resize before asking main for another size. */
const RESIZE_SETTLE_MS = 150;
/** The smallest picture asked for, in device pixels. */
const MIN_SIZE = 32;

export interface PageThumbProps {
  readonly tabId: string;
  /** The surface it is on can be seen (its section is on screen, its tab is in front). */
  readonly active: boolean;
  readonly className?: string;
  /**
   * The agent whose page it is: its pointer is drawn over the picture, as over the page shown
   * large. `works`: the agent works on this page now (it is in view, at rest until it acts).
   */
  readonly pointer?: {
    readonly name: string;
    readonly color: string;
    readonly works: boolean;
  } | null;
}

/**
 * The box's own size in device pixels: the picture is cut to it exactly, so it
 * is shown pixel for pixel and nothing of the page is lost past the box's edge.
 */
const deviceSize = (value: number): number => Math.min(4096, Math.max(MIN_SIZE, Math.round(value)));

/**
 * A still picture of a page, kept current while it can be seen: main sends
 * the page's last picture when this comes on screen and a new one only after
 * the page changed, a few seconds apart at most. Nothing is asked while it is
 * off screen, its surface is not seen or the window is hidden; a picture
 * scrolled out of view is let go. One page per thumbnail: give another page
 * its own (a `key`).
 */
export function PageThumb({ tabId, active, className = '', pointer = null }: PageThumbProps) {
  const thumbId = `t${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const box = useRef<HTMLDivElement>(null);
  const windowShown = useWindowVisibility() !== 'hidden';
  const [onScreen, setOnScreen] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [shot, setShot] = useState<{
    src: string;
    width: number;
    height: number;
    scale: number;
  } | null>(null);
  const src = shot?.src ?? null;
  const live = active && windowShown && onScreen && size !== null;

  // Where the box is, and how big (in device pixels).
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = (): void => {
      const r = element.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      if (r.width < 16 || r.height < 16) {
        setSize(null);
        return;
      }
      const width = deviceSize(r.width * ratio);
      const height = deviceSize(r.height * ratio);
      setSize((before) =>
        before !== null && before.width === width && before.height === height
          ? before
          : { width, height },
      );
    };
    const resize = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, RESIZE_SETTLE_MS);
    });
    resize.observe(element);
    const intersection = new IntersectionObserver((entries) =>
      setOnScreen(entries.some((entry) => entry.isIntersecting)),
    );
    intersection.observe(element);
    measure();
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      intersection.disconnect();
    };
  }, []);

  // Asked only while it can be seen; asked again when its size changes.
  useEffect(() => {
    if (!live || size === null) return;
    views.send({ type: 'thumb', thumbId, tabId, width: size.width, height: size.height });
  }, [live, size, thumbId, tabId]);

  useEffect(() => {
    if (!live) return;
    return () => views.send({ type: 'thumbStop', thumbId });
  }, [live, thumbId]);

  // The agent's acts on the page: its pointer over the picture, when the card draws one.
  const [act, setAct] = useState<PointerState | null>(null);
  useEffect(
    () =>
      views.onThumb(thumbId, (message) => {
        if (message.tabId !== tabId) return;
        if (message.type === 'thumbAct') {
          setAct((before) => pointerAfter(before, message.action));
          return;
        }
        setShot({
          src: `data:image/png;base64,${message.data}`,
          width: message.width,
          height: message.height,
          scale: message.scale,
        });
      }),
    [thumbId, tabId],
  );
  const acted = useJustActed(act);

  // Scrolled out of view, the picture is let go: only what is on screen holds one.
  useEffect(() => {
    if (!onScreen) setShot(null);
  }, [onScreen]);

  const ratio = window.devicePixelRatio || 1;
  return (
    <div ref={box} className={className} data-thumb={src === null ? 'empty' : 'shown'}>
      {shot !== null && (
        // Shown pixel for pixel: its size in device pixels, over the screen's density.
        <img
          src={shot.src}
          alt=""
          decoding="async"
          draggable={false}
          style={{ width: shot.width / ratio, height: shot.height / ratio }}
        />
      )}
      {pointer != null && shot !== null && size !== null && (
        <AgentPointer
          state={act}
          rest={restIn({ width: size.width / ratio, height: size.height / ratio })}
          scale={shot.scale}
          shown={pointer.works || acted}
          name={pointer.name}
          color={pointer.color}
          small
        />
      )}
    </div>
  );
}
