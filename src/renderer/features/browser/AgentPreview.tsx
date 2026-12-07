import { useEffect, useId, useRef, useState } from 'react';
import type { PreviewAction, ProfileId } from '../../../shared/browser';
import { useStrings } from '../../lib/i18n';
import { useWindowVisibility } from '../../lib/visibility';
import { browserViewStrings } from './strings';
import { useBrowserTab, views } from './views';

/** How long the current action's words stay after the last action. */
const LABEL_MS = 3000;
/** How long an element stays outlined after it was acted on. */
const HIGHLIGHT_MS = 1200;
/** Waits this long after a resize before asking main for another frame size. */
const RESIZE_SETTLE_MS = 150;

export interface AgentPreviewProps {
  readonly agentId: string;
  /** Shows this tab instead of following the one the agent drives. */
  readonly tabId?: string | null;
  readonly className?: string;
  /**
   * `screen` (default): the page centred in the box. `page`: the page at the
   * top of the box with rounded corners and a hairline edge, as a page laid on
   * the surface rather than a screen in a frame.
   */
  readonly shape?: 'screen' | 'page';
}

interface Fit {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

/**
 * A live, read-only view of what an agent does in its browser: frames of the
 * tab it drives (a few a second, sized to this box), an eased cursor, a ripple
 * where it clicks, the element it acts on outlined, and its current action in
 * words. Nothing is sent while the box is off screen or the window is hidden.
 */
export function AgentPreview({
  agentId,
  tabId = null,
  className = '',
  shape = 'screen',
}: AgentPreviewProps) {
  const s = useStrings(browserViewStrings);
  const previewId = `p${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const ripple = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  const fit = useRef<Fit | null>(null);
  const shapeRef = useRef(shape);
  shapeRef.current = shape;
  /** The radius of the page's corners, read once: not every frame. */
  const radius = useRef<number | null>(null);
  const windowShown = useWindowVisibility() !== 'hidden';
  const [onScreen, setOnScreen] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [shown, setShown] = useState<string | null | undefined>(undefined);
  const [label, setLabel] = useState<string | null>(null);
  const shownTab = useBrowserTab(shown ?? '');
  const profile: ProfileId = `agent:${agentId}`;
  const active = windowShown && onScreen && size !== null;

  // Where the box is, and how big.
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = (): void => {
      const r = element.getBoundingClientRect();
      setSize(r.width >= 16 && r.height >= 16 ? { width: r.width, height: r.height } : null);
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

  // The preview runs only while it can be seen.
  useEffect(() => {
    if (!active || size === null) return;
    const ratio = window.devicePixelRatio || 1;
    const width = clamp(Math.round(size.width * ratio), 16, 4096);
    const height = clamp(Math.round(size.height * ratio), 16, 4096);
    views.send({ type: 'preview', previewId, profile, tabId, width, height });
  }, [active, size, previewId, profile, tabId]);

  useEffect(() => {
    if (!active) return;
    return () => views.send({ type: 'previewStop', previewId });
  }, [active, previewId]);

  // Frames, the tab shown, and the agent's actions.
  useEffect(() => {
    let decoding = false;
    let pending: { data: string; vw: number; vh: number } | null = null;
    let labelTimer: ReturnType<typeof setTimeout> | undefined;
    let highlightTimer: ReturnType<typeof setTimeout> | undefined;

    const draw = async (): Promise<void> => {
      if (decoding || pending === null) return;
      decoding = true;
      const frame = pending;
      pending = null;
      try {
        const bytes = Uint8Array.from(atob(frame.data), (c) => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const target = canvas.current;
        const element = box.current;
        if (target !== null && element !== null) {
          const ratio = window.devicePixelRatio || 1;
          const w = element.clientWidth;
          const h = element.clientHeight;
          if (target.width !== Math.round(w * ratio)) target.width = Math.round(w * ratio);
          if (target.height !== Math.round(h * ratio)) target.height = Math.round(h * ratio);
          const scale = Math.min(w / frame.vw, h / frame.vh);
          const page = shapeRef.current === 'page';
          const x = (w - frame.vw * scale) / 2;
          const y = page ? 0 : (h - frame.vh * scale) / 2;
          fit.current = { x, y, scale };
          const context = target.getContext('2d');
          if (context !== null) {
            const dw = frame.vw * scale;
            const dh = frame.vh * scale;
            context.setTransform(1, 0, 0, 1, 0, 0);
            context.clearRect(0, 0, target.width, target.height);
            context.imageSmoothingQuality = 'high';
            context.save();
            if (page) {
              // The page's own corners, the radius of a card.
              if (radius.current === null) radius.current = tokenPx('--r-lg', 12);
              context.beginPath();
              context.roundRect(
                x * ratio,
                y * ratio,
                dw * ratio,
                dh * ratio,
                radius.current * ratio,
              );
              context.clip();
            }
            context.drawImage(image, x * ratio, y * ratio, dw * ratio, dh * ratio);
            context.restore();
            const line = edge.current;
            if (line !== null) {
              line.style.transform = `translate(${x}px, ${y}px)`;
              line.style.width = `${dw}px`;
              line.style.height = `${dh}px`;
              line.style.opacity = '1';
            }
          }
        }
        image.close();
      } catch {
        // A frame that cannot be decoded is skipped; the next one replaces it.
      } finally {
        decoding = false;
        if (pending !== null) void draw();
      }
    };

    const act = (action: PreviewAction): void => {
      setLabel(action.label);
      clearTimeout(labelTimer);
      labelTimer = setTimeout(() => setLabel(null), LABEL_MS);
      const f = fit.current;
      if (f === null) return;
      const at = (vx: number, vy: number) => ({ x: f.x + vx * f.scale, y: f.y + vy * f.scale });
      if (action.x !== null && action.y !== null && cursor.current !== null) {
        const p = at(action.x, action.y);
        cursor.current.style.opacity = '1';
        cursor.current.style.transform = `translate(${p.x}px, ${p.y}px)`;
        if (action.kind === 'click' && ripple.current !== null) {
          ripple.current.style.transform = `translate(${p.x}px, ${p.y}px)`;
          ripple.current.animate(
            [
              { scale: '0.3', opacity: 0.5 },
              { scale: '1.6', opacity: 0 },
            ],
            { duration: tokenMs('--dur-4', 300) * 2, easing: 'ease-out' },
          );
        }
      }
      const element = highlight.current;
      if (action.box !== null && element !== null) {
        const p = at(action.box.x, action.box.y);
        element.style.transform = `translate(${p.x}px, ${p.y}px)`;
        element.style.width = `${action.box.width * f.scale}px`;
        element.style.height = `${action.box.height * f.scale}px`;
        element.style.opacity = '1';
        clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => {
          element.style.opacity = '0';
        }, HIGHLIGHT_MS);
      }
    };

    const off = views.onPreview(previewId, (message) => {
      switch (message.type) {
        case 'previewTab':
          setShown(message.tabId);
          if (message.tabId === null) {
            const target = canvas.current;
            target?.getContext('2d')?.clearRect(0, 0, target.width, target.height);
            fit.current = null;
            if (edge.current !== null) edge.current.style.opacity = '0';
          }
          return;
        case 'frame':
          pending = { data: message.data, vw: message.viewportWidth, vh: message.viewportHeight };
          void draw();
          return;
        case 'action':
          act(message.action);
          return;
      }
    });
    return () => {
      off();
      clearTimeout(labelTimer);
      clearTimeout(highlightTimer);
    };
  }, [previewId]);

  const title = shownTab?.title ?? '';
  const words =
    label !== null ? (
      <p className="pointer-events-none absolute bottom-8 left-8 max-w-[calc(100%-16px)] truncate rounded-md bg-raised px-8 py-4 text-meta text-ink-2 hairline">
        {label}
      </p>
    ) : null;
  return (
    <div
      ref={box}
      className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${className}`}
      role="img"
      aria-label={s.previewLabel(title || agentId)}
      data-agent-preview={agentId}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      {shape === 'page' && (
        // The page's edge; the action's words sit inside its lower corner.
        <div
          ref={edge}
          className="pointer-events-none absolute top-0 left-0 rounded-lg opacity-0 hairline"
        >
          {words}
        </div>
      )}
      <div
        ref={highlight}
        className="pointer-events-none absolute top-0 left-0 rounded-sm opacity-0 outline-2 outline-(--accent) transition-opacity duration-(--dur-3)"
      />
      <div
        ref={ripple}
        className="pointer-events-none absolute top-0 left-0 -mt-12 -ml-12 size-24 rounded-full bg-(--accent) opacity-0"
      />
      <div
        ref={cursor}
        className="pointer-events-none absolute top-0 left-0 opacity-0 transition-[transform,opacity] duration-(--dur-4) ease-(--ease-move)"
      >
        <svg width="16" height="20" viewBox="0 0 16 20" aria-hidden="true">
          <path
            d="M1 1 L1 16 L5 12 L8 19 L11 18 L8 11 L14 11 Z"
            fill="var(--text)"
            stroke="var(--bg-surface)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      {shown === null ? (
        <p className="absolute inset-0 flex items-center justify-center text-ui text-ink-2">
          {s.nothingOpen}
        </p>
      ) : null}
      {shape === 'screen' && words}
    </div>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** A length token in pixels. */
function tokenPx(name: string, fallback: number): number {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(name),
  );
  return Number.isFinite(value) ? value : fallback;
}

/** A duration token in milliseconds. */
function tokenMs(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith('ms') ? value : value * 1000;
}
