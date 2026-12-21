import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isRunnablePath } from '../../../../shared/files';
import { useStrings } from '../../../lib/i18n';
import { MOTION } from '../../../styles/motion';
import { Dialog } from '../../../ui/Dialog';
import { IconButton } from '../../../ui/IconButton';
import { lookOfImage } from '../../../ui/tile-look';
import { useThread } from '../context';
import { sameKey, type Viewable } from './derive';
import { useImageSrc } from './source';
import { mediaStrings } from './strings';

/** One thing in the viewer; `src` when the caller already has the address (no file actions then). */
export type ViewerEntry = Viewable & { readonly src?: string };

export interface MediaViewerProps {
  readonly entries: readonly ViewerEntry[];
  /** The path of the entry on screen. */
  readonly current: string;
  readonly onCurrent: (path: string) => void;
  readonly onClose: () => void;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 16;
const STEP = 1.2;
/** A press that moves less than this is a press, not a drag. */
const DRAG_PX = 4;

function clamp(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The picture on screen as a PNG, for the clipboard (the only picture type it takes). */
async function pngOf(image: HTMLImageElement): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas');
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob === null ? reject(new Error('no picture')) : resolve(blob)),
      'image/png',
    );
  });
}

function Stage({
  entry,
  scale,
  setScale,
  image,
}: {
  readonly entry: ViewerEntry;
  readonly scale: number | null;
  readonly setScale: (scale: number | null) => void;
  readonly image: React.RefObject<HTMLImageElement | null>;
}) {
  const s = useStrings(mediaStrings);
  const loaded = useImageSrc(entry.src === undefined ? entry.path : '');
  const src = entry.src ?? loaded;
  const stage = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [plate, setPlate] = useState<'light' | 'dark' | null>(null);
  const anchor = useRef<{ x: number; y: number; ratio: number; left: number; top: number } | null>(
    null,
  );

  // Wheel zoom keeps the point under the pointer where it is.
  useEffect(() => {
    const element = stage.current;
    if (element === null || entry.kind !== 'image') return;
    const onWheel = (event: WheelEvent): void => {
      const picture = image.current;
      if (picture === null || picture.naturalWidth === 0) return;
      event.preventDefault();
      const now = scale ?? picture.clientWidth / picture.naturalWidth;
      const next = clamp(event.deltaY < 0 ? now * STEP : now / STEP);
      const box = element.getBoundingClientRect();
      anchor.current = {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
        ratio: next / now,
        left: element.scrollLeft,
        top: element.scrollTop,
      };
      setScale(next);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [entry.kind, scale, setScale, image]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new scale is drawn
  useLayoutEffect(() => {
    const element = stage.current;
    const at = anchor.current;
    if (element === null || at === null) return;
    anchor.current = null;
    element.scrollLeft = (at.left + at.x) * at.ratio - at.x;
    element.scrollTop = (at.top + at.y) * at.ratio - at.y;
  }, [scale]);

  // A zoomed picture is moved by dragging it; one that is seen whole takes its real size where it
  // is pressed, and a press without a drag brings it back whole.
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );
  const pressed = useRef<{ readonly x: number; readonly y: number } | null>(null);
  /** The press that brought the picture back whole is not also the one that opens it again. */
  const settled = useRef(false);
  const zoomed = scale !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new scale is drawn
  useLayoutEffect(() => {
    const element = stage.current;
    const picture = image.current;
    const at = pressed.current;
    if (element === null || picture === null || at === null) return;
    pressed.current = null;
    element.scrollLeft = picture.offsetLeft + picture.offsetWidth * at.x - element.clientWidth / 2;
    element.scrollTop = picture.offsetTop + picture.offsetHeight * at.y - element.clientHeight / 2;
  }, [scale]);

  if (src === undefined || failed === src) {
    return (
      <div className="md-viewer-stage" data-empty="">
        <p className="md-viewer-note">{entry.stored ? s.notKept : s.unreadable}</p>
      </div>
    );
  }
  return (
    <div
      ref={stage}
      className="md-viewer-stage"
      data-zoomed={zoomed ? '' : undefined}
      onPointerDown={(event) => {
        settled.current = false;
        if (!zoomed || event.button !== 0 || entry.kind !== 'image') return;
        const element = event.currentTarget;
        element.setPointerCapture(event.pointerId);
        drag.current = {
          x: event.clientX,
          y: event.clientY,
          left: element.scrollLeft,
          top: element.scrollTop,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const from = drag.current;
        if (from === null) return;
        if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_PX) from.moved = true;
        event.currentTarget.scrollLeft = from.left - (event.clientX - from.x);
        event.currentTarget.scrollTop = from.top - (event.clientY - from.y);
      }}
      onPointerUp={() => {
        if (drag.current !== null && !drag.current.moved) {
          settled.current = true;
          setScale(null);
        }
        drag.current = null;
      }}
    >
      {entry.kind === 'image' && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the keys 1 and 0 do the same, on the viewer
        <img
          ref={image}
          src={src}
          alt={entry.name}
          crossOrigin="anonymous"
          draggable={false}
          decoding="async"
          onClick={(event) => {
            const picture = event.currentTarget;
            // Whole already at its real size: there is nothing larger to show.
            if (zoomed || settled.current || picture.clientWidth >= picture.naturalWidth) return;
            const box = picture.getBoundingClientRect();
            pressed.current = {
              x: (event.clientX - box.left) / box.width,
              y: (event.clientY - box.top) / box.height,
            };
            setScale(1);
          }}
          data-plate={plate ?? undefined}
          onLoad={(event) => setPlate(lookOfImage(event.currentTarget).plate)}
          onError={() => setFailed(src)}
          style={
            scale === null
              ? undefined
              : {
                  width: `${Math.round((image.current?.naturalWidth ?? 0) * scale)}px`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }
          }
        />
      )}
      {entry.kind === 'video' && (
        // biome-ignore lint/a11y/useMediaCaption: a clip a tool made has no captions to offer
        <video
          src={src}
          controls
          autoPlay={false}
          preload="metadata"
          onError={() => setFailed(src)}
        />
      )}
      {entry.kind === 'audio' && (
        // biome-ignore lint/a11y/useMediaCaption: a sound a tool made has no captions to offer
        <audio src={src} controls preload="metadata" onError={() => setFailed(src)} />
      )}
    </div>
  );
}

/**
 * The viewer: one picture, clip or sound large over the thread. Fits the
 * window, shows its actual size, zooms with the wheel around the pointer,
 * walks to the previous and next thing of the thread, copies the picture,
 * saves a copy, shows it in its folder and opens it in its app. Escape
 * closes it and the focus goes back where it was.
 */
export function MediaViewer({ entries, current, onCurrent, onClose }: MediaViewerProps) {
  const s = useStrings(mediaStrings);
  const { actions } = useThread();
  const index = Math.max(
    0,
    entries.findIndex((entry) => sameKey(entry.path) === sameKey(current)),
  );
  const entry = entries[index] as ViewerEntry;
  const [scale, setScale] = useState<number | null>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const previous = index > 0 ? entries[index - 1] : undefined;
  const next = index < entries.length - 1 ? entries[index + 1] : undefined;

  // Another entry starts fitted.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the entry on screen is what resets it
  useEffect(() => setScale(null), [entry.path]);

  const go = useCallback(
    (target: ViewerEntry | undefined) => {
      if (target !== undefined) onCurrent(target.path);
    },
    [onCurrent],
  );

  const fitted = scale === null;
  const zoomBy = (factor: number): void => {
    const picture = image.current;
    if (picture === null || picture.naturalWidth === 0) return;
    setScale(clamp((scale ?? picture.clientWidth / picture.naturalWidth) * factor));
  };

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const target = event.target as HTMLElement;
    if (target.tagName === 'VIDEO' || target.tagName === 'AUDIO') return;
    if (event.key === 'ArrowLeft') go(previous);
    else if (event.key === 'ArrowRight') go(next);
    else if (entry.kind !== 'image') return;
    else if (event.key === '+' || event.key === '=') zoomBy(STEP);
    else if (event.key === '-') zoomBy(1 / STEP);
    else if (event.key === '0') setScale(null);
    else if (event.key === '1') setScale(1);
    else return;
    event.preventDefault();
  };

  const own = entry.src === undefined;
  // The viewer is a dialog, and a toast never draws over one: the glyph says what happened.
  const [copied, setCopied] = useState<{ ok: boolean; text: string } | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copyFile = actions.onCopyMediaFile;
  const [copying, setCopying] = useState(false);
  const copy = async (): Promise<void> => {
    let said: { ok: boolean; text: string };
    if (entry.kind === 'image') {
      const picture = image.current;
      if (picture === null) return;
      try {
        const png = await pngOf(picture);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        said = { ok: true, text: s.copied };
      } catch (error) {
        said = { ok: false, text: s.copyFailed(reason(error)) };
      }
    } else {
      // A clip or a sound goes on the clipboard as the file itself.
      if (copyFile === undefined || copying) return;
      setCopying(true);
      try {
        await copyFile(entry.path);
        said = { ok: true, text: entry.kind === 'video' ? s.videoCopied : s.fileCopied };
      } catch (error) {
        said = { ok: false, text: s.fileCopyFailed(reason(error)) };
      } finally {
        setCopying(false);
      }
    }
    setCopied(said);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(
      () => setCopied(null),
      said.ok ? MOTION.copyConfirm : MOTION.copyConfirm * 4,
    );
  };
  const save = actions.onSaveMedia;
  const reveal = actions.onRevealMedia;
  const openWith = actions.onOpenMedia;
  // Focus starts on the viewer itself: arrow keys walk at once, and no button's tooltip shows.
  const body = useRef<HTMLDivElement>(null);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={entry.name}
      size="lg"
      bare
      className="md-viewer"
      initialFocus={body}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys walk the thread's pictures */}
      <div ref={body} tabIndex={-1} className="md-viewer-body" onKeyDown={onKeyDown}>
        <div className="md-viewer-head">
          <span className="md-viewer-name">{entry.name}</span>
          {entries.length > 1 && (
            <span className="md-viewer-count">{s.position(index + 1, entries.length)}</span>
          )}
          <span className="md-viewer-fill" />
          {entry.kind === 'image' && (
            <>
              <IconButton
                label={s.zoomOut}
                icon="zoom-out"
                size={28}
                onClick={() => zoomBy(1 / STEP)}
              />
              <IconButton
                label={fitted ? s.actualSize : s.fit}
                icon={fitted ? 'maximize' : 'minimize'}
                size={28}
                onClick={() => setScale(fitted ? 1 : null)}
              />
              <IconButton label={s.zoomIn} icon="zoom-in" size={28} onClick={() => zoomBy(STEP)} />
              <IconButton
                label={copied?.text ?? s.copyPicture}
                icon={copied === null ? 'copy' : copied.ok ? 'check' : 'circle-alert'}
                size={28}
                data-copied={copied?.ok ? '' : undefined}
                data-failed={copied !== null && !copied.ok ? '' : undefined}
                onClick={() => void copy()}
              />
              <span className="sr-only" role="status">
                {copied?.text ?? ''}
              </span>
            </>
          )}
          {entry.kind !== 'image' && own && copyFile !== undefined && (
            <>
              <IconButton
                label={copied?.text ?? (entry.kind === 'video' ? s.copyVideo : s.copyFile)}
                icon={copied === null ? 'copy' : copied.ok ? 'check' : 'circle-alert'}
                size={28}
                aria-busy={copying}
                data-copied={copied?.ok ? '' : undefined}
                data-failed={copied !== null && !copied.ok ? '' : undefined}
                onClick={() => void copy()}
              />
              <span className="sr-only" role="status">
                {copied?.text ?? ''}
              </span>
            </>
          )}
          {own && save !== undefined && (
            <IconButton
              label={s.saveCopy}
              icon="download"
              size={28}
              onClick={() => save(entry.path, entry.name)}
            />
          )}
          {own && reveal !== undefined && (
            <IconButton
              label={s.showInFolder}
              icon="folder-open"
              size={28}
              onClick={() => reveal(entry.path)}
            />
          )}
          {own && openWith !== undefined && !isRunnablePath(entry.path) && (
            <IconButton
              label={s.openWithApp}
              icon="external-link"
              size={28}
              onClick={() => openWith(entry.path)}
            />
          )}
          <IconButton label={s.close} icon="x" size={28} onClick={onClose} />
        </div>
        <div className="md-viewer-main">
          {previous !== undefined && (
            <IconButton
              className="md-viewer-step"
              data-side="previous"
              label={s.previous}
              icon="chevron-left"
              size={32}
              onClick={() => go(previous)}
            />
          )}
          <Stage key={entry.path} entry={entry} scale={scale} setScale={setScale} image={image} />
          {next !== undefined && (
            <IconButton
              className="md-viewer-step"
              data-side="next"
              label={s.next}
              icon="chevron-right"
              size={32}
              onClick={() => go(next)}
            />
          )}
        </div>
      </div>
    </Dialog>
  );
}
