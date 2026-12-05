import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { IconButton } from '../../../ui/IconButton';
import { type Area, dragArea, isArea, type Point, type Size } from './capture';
import { browserTabStrings } from './strings';

export interface CaptureLayerProps {
  /** The picture is being cut and stored: the chosen area stays, nothing else can be chosen. */
  readonly busy: boolean;
  /** An area was chosen (`null`: the whole page). `box` is the page box it was measured in. */
  readonly onTake: (area: Area | null, box: Size) => void;
  readonly onCancel: () => void;
}

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

/**
 * Over the page while "Add screenshot to message" chooses what to keep. The
 * page under it is its still image, so this draws on top of it: a drag marks
 * an area and dims the rest; Enter takes the whole page; Escape leaves.
 */
export function CaptureLayer({ busy, onTake, onCancel }: CaptureLayerProps) {
  const s = useStrings(browserTabStrings);
  const layer = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ readonly start: Point; readonly end: Point } | null>(null);
  /** The area that was taken, kept on screen while it is stored. */
  const [taken, setTaken] = useState<Area | null>(null);
  const latest = useRef({ busy, onTake, onCancel });
  latest.current = { busy, onTake, onCancel };

  const boxSize = (): Size => {
    const rect = layer.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  };
  const pointOf = (event: { readonly clientX: number; readonly clientY: number }): Point => {
    const rect = layer.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };

  // The keys work wherever the focus is: the layer is what the person is doing now.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        latest.current.onCancel();
      } else if (event.key === 'Enter' && !latest.current.busy && !isTyping(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        const rect = layer.current?.getBoundingClientRect();
        latest.current.onTake(null, { width: rect?.width ?? 0, height: rect?.height ?? 0 });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (busy || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    setTaken(null);
    setDrag({ start: point, end: point });
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag !== null) setDrag({ start: drag.start, end: pointOf(event) });
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag === null) return;
    const box = boxSize();
    const area = dragArea(drag.start, pointOf(event), box);
    setDrag(null);
    // A press without a drag chooses nothing: the layer stays as it was.
    if (!isArea(area)) return;
    setTaken(area);
    onTake(area, box);
  };

  const area = drag !== null ? dragArea(drag.start, drag.end, boxSize()) : busy ? taken : null;

  return (
    // biome-ignore lint/a11y/useSemanticElements: a surface to drag on, not a set of form fields
    <div
      ref={layer}
      className="db-capture"
      role="group"
      aria-label={s.captureLabel}
      aria-busy={busy || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      {area !== null && (
        <div
          className="db-capture-area"
          style={{ left: area.x, top: area.y, width: area.width, height: area.height }}
        />
      )}
      {drag === null && !busy && (
        <div
          className="db-capture-hint ui-glass"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span>{s.captureHint}</span>
          <IconButton label={s.cancel} icon="x" size={24} keys="Esc" onClick={onCancel} />
        </div>
      )}
    </div>
  );
}
