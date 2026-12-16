import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import type { BackdropColor, BackdropKind } from '../../../../shared/appearance';
import { watchOnScreen } from '../../../lib/on-screen';
import { onWindowVisibility } from '../../../lib/visibility';
import { type Rgb, sameRgb, toRgb } from '../rgb';
import { usePictureUrl } from './picture';
import type { BackdropConfig, Renderer } from './protocol';
import { cellSize, cellsFor, MAX_ZONES } from './scene';
import { BackdropSession } from './session';
import { type BackdropZone, stageNote } from './shared';
import { type Conditions, shouldRun, stopReasons } from './stop';
import '../motif.css';

export type { BackdropZone } from './shared';

export interface BackdropProps {
  /** Off: nothing is drawn (Appearance → Background). */
  readonly on?: boolean;
  /** The glow that comes with the app, or the person's own picture (when there is one). */
  readonly kind?: BackdropKind;
  /** The stamp of the person's own picture; empty while there is none. */
  readonly picture?: string;
  /** 10 to 100. The glow's only. */
  readonly intensity?: number;
  /** The glow's grain: 3, 4 or 5 pixels. */
  readonly grain?: number;
  readonly color?: BackdropColor;
  /** A press on the background swells the glow's light there. */
  readonly interactive?: boolean;
  /**
   * The shell already draws the background behind everything (the translucent window): this
   * one draws nothing and only tells it where the empty thread is.
   */
  readonly shared?: boolean;
  /**
   * Where nothing may be drawn: the greeting, then the composer. The last zone
   * is where the dissolve starts.
   */
  readonly clearZones?: readonly BackdropZone[];
  /** The composer has text: the glow calms to 60 %. */
  readonly calm?: boolean;
  /** The first message was sent: the backdrop dissolves and releases everything. */
  readonly leaving?: boolean;
  /** Called once nothing is left of it; unmount it then. */
  readonly onGone?: () => void;
  /** Holds it still on its current frame, for a reason only the host knows. */
  readonly paused?: boolean;
  /** Draws in software even when WebGL is there. For the development page. */
  readonly software?: boolean;
  /** Dissolves six times slower, to look at it. For the development page. */
  readonly slow?: boolean;
}

/** After the empty state settles, how long until the backdrop appears, fades in and, at the end, dissolves. */
export const BACKDROP_DELAY_MS = 400;
export const BACKDROP_FADE_MS = 600;
export const BACKDROP_DISSOLVE_MS = 280;

const NO_ZONES: readonly BackdropZone[] = [];
const INTERACTIVE =
  'a, button, input, textarea, select, label, summary, [contenteditable], [role="button"], [role="textbox"], [role="menuitem"], [role="option"], [tabindex]:not([role="log"])';
/** What is content even where it has no text: a picture, a drawing, a frame. */
const MEDIA = 'img, svg, video, canvas, iframe, picture';

type Phase = 'waiting' | 'shown' | 'settled' | 'leaving' | 'gone';

/** The middle of the backdrop is sampled on a grid of five by five points: where, along each side. */
const SAMPLES = [0.34, 0.42, 0.5, 0.58, 0.66] as const;
/** How often the middle is looked at while the backdrop could run. */
const LOOK_MS = 500;
/** The closest two reads of the glow's color may be, while it keeps changing. */
const INK_READ_MS = 250;

/**
 * What the backdrop stands behind: its parent, or above it while the parent is only a layer
 * hidden from assistive technology (the empty thread puts the backdrop in such a layer, beside
 * its content, not around it).
 */
function hostOf(element: Element): Element {
  let host = element.parentElement ?? element;
  while (host.getAttribute('aria-hidden') === 'true' && host.parentElement !== null) {
    host = host.parentElement;
  }
  return host;
}

/** True when something that does not belong to the container is drawn over the middle of the backdrop. */
function coveredAt(backdrop: Element, container: Element): boolean {
  const rect = backdrop.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  return SAMPLES.some((v) =>
    SAMPLES.some((u) => {
      const top = document.elementFromPoint(rect.left + rect.width * u, rect.top + rect.height * v);
      return top !== null && !container.contains(top);
    }),
  );
}

/**
 * True when a press landed on the background: not on a control, a picture or a
 * line of text. The element pressed is the deepest one under the pointer, so
 * any text there is one of its own text nodes.
 */
export function onBackground(event: PointerEvent): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  if (target.closest(INTERACTIVE) !== null || target.closest(MEDIA) !== null) return false;
  for (const node of target.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? '').trim() === '') continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      if (
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * The background: a still glow, heavier toward one corner, that swells softly
 * wherever the background is pressed; or the person's own picture, still and
 * covered enough for text to read. Mount it inside a positioned
 * container that isolates its stacking (`isolation: isolate`): it fills the
 * container, behind everything in it.
 */
export function Backdrop(props: BackdropProps) {
  if (props.on === false) return <NoBackdrop {...props} />;
  if (props.shared === true) return <StageNoteBackdrop {...props} />;
  if (props.kind === 'picture' && (props.picture ?? '') !== '')
    return <PictureBackdrop {...props} />;
  return <DrawnBackdrop {...props} />;
}

function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Nothing to show: leaving is over at once. */
function NoBackdrop({ leaving = false, onGone }: BackdropProps) {
  const gone = useLatest(onGone);
  useEffect(() => {
    if (leaving) gone.current?.();
  }, [leaving, gone]);
  return null;
}

/**
 * The empty thread while the shell draws the background: tells it where the
 * thread's clear zones are, in window coordinates, for as long as the thread
 * is empty and on screen.
 */
function StageNoteBackdrop({
  clearZones = NO_ZONES,
  calm = false,
  leaving = false,
  paused = false,
  onGone,
}: BackdropProps) {
  const root = useRef<HTMLDivElement>(null);
  const gone = useLatest(onGone);
  const [box, setBox] = useState<{ readonly left: number; readonly top: number } | undefined>();

  useEffect(() => {
    if (leaving) gone.current?.();
  }, [leaving, gone]);

  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const measure = (): void => {
      const rect = element.getBoundingClientRect();
      setBox((now) =>
        now?.left === rect.left && now.top === rect.top ? now : { left: rect.left, top: rect.top },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (leaving || paused || box === undefined) return;
    stageNote.set({
      calm,
      zones: clearZones.map((zone) => ({ ...zone, x: zone.x + box.left, y: zone.y + box.top })),
    });
    return () => stageNote.set(undefined);
  }, [leaving, paused, box, calm, clearZones]);

  return <div ref={root} className="motif-backdrop" data-note="" aria-hidden="true" />;
}

function levelOf(phase: Phase, intensity: number, calm: boolean): number {
  if (phase !== 'shown' && phase !== 'settled') return 0;
  const strength = Math.min(100, Math.max(10, intensity)) / 100;
  return strength * (calm ? 0.6 : 1);
}

/**
 * The veil's band over one's own picture on the new-thread screen: from the left of the clear
 * zones (the greeting, the box) to their right, widened by the veil's eased sides. Undefined
 * without zones.
 */
function veilStyle(zones: readonly BackdropZone[]): CSSProperties | undefined {
  if (zones.length === 0) return undefined;
  const left = Math.min(...zones.map((zone) => zone.x));
  const right = Math.max(...zones.map((zone) => zone.x + zone.width));
  return {
    '--veil-left': `calc(${left}px - var(--veil-fade))`,
    '--veil-width': `calc(${Math.max(0, right - left)}px + 2 * var(--veil-fade))`,
  } as CSSProperties;
}

/**
 * The person's own picture, on the new-thread screen: still, covered by the surface enough for
 * the sidebar to read (`--picture-cover`), and veiled and blurred in a band behind the greeting
 * and the box. It fades in once decoded and out on the first message; nothing else moves on it.
 */
function PictureBackdrop({
  picture = '',
  leaving = false,
  onGone,
  clearZones = NO_ZONES,
}: BackdropProps) {
  const url = usePictureUrl(picture);
  const band = veilStyle(clearZones);
  const gone = useLatest(onGone);
  const [phase, setPhase] = useState<Phase>('waiting');

  useEffect(() => {
    if (url === undefined) return;
    let live = true;
    const image = new Image();
    image.src = url;
    void image
      .decode()
      .catch(() => undefined)
      .then(() => {
        if (live) setPhase((now) => (now === 'waiting' ? 'shown' : now));
      });
    return () => {
      live = false;
    };
  }, [url]);

  useEffect(() => {
    if (phase !== 'shown') return;
    const timer = setTimeout(
      () => setPhase((now) => (now === 'shown' ? 'settled' : now)),
      BACKDROP_FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only the moment `leaving` turns true matters
  useEffect(() => {
    if (!leaving) return;
    setPhase((now) => (now === 'gone' ? now : 'leaving'));
    const timer = setTimeout(() => {
      setPhase('gone');
      gone.current?.();
    }, BACKDROP_DISSOLVE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  if (phase === 'gone') return null;
  const level = phase === 'shown' || phase === 'settled' ? 1 : 0;
  return (
    <div
      className="motif-backdrop"
      data-kind="picture"
      data-phase={phase}
      aria-hidden="true"
      style={{ '--motif-level': level } as CSSProperties}
    >
      <div
        className="motif-backdrop-layer"
        style={url === undefined ? undefined : { backgroundImage: `url("${url}")` }}
      >
        {band !== undefined && url !== undefined && (
          <>
            {/* The picture blurred, faded in by the same mask as the veil: a filter that a mask reaches. */}
            <div
              className="motif-backdrop-blur"
              style={{ ...band, backgroundImage: `url("${url}")` }}
            />
            <div className="motif-backdrop-veil" style={band} />
          </>
        )}
      </div>
    </div>
  );
}

interface Box {
  readonly width: number;
  readonly height: number;
}

type Battery = EventTarget & { readonly charging: boolean };

export function DrawnBackdrop({
  intensity = 60,
  grain = 4,
  color = 'ink',
  interactive = true,
  clearZones = NO_ZONES,
  calm = false,
  leaving = false,
  onGone,
  paused = false,
  software = false,
  slow = false,
}: BackdropProps) {
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const session = useRef<BackdropSession | undefined>(undefined);
  const running = useRef(false);
  const [phase, setPhase] = useState<Phase>('waiting');
  const [armed, setArmed] = useState(false);
  const [box, setBox] = useState<Box | undefined>(undefined);
  const [ink, setInk] = useState<Rgb | undefined>(undefined);
  const [contextLost, setContextLost] = useState(false);
  /** Counts the sessions opened, so the effects that follow one start over with the next. */
  const [opened, setOpened] = useState(0);
  const gone = useLatest(onGone);

  const cell = cellSize(Math.min(5, Math.max(3, Math.round(grain))));

  // The box, in whole pixels.
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      setBox((now) => (now?.width === next.width && now.height === next.height ? now : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The color, read from the tokens and followed when the theme or the accent changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the color setting changes the computed color read here
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      timer = undefined;
      last = performance.now();
      const next = toRgb(getComputedStyle(element).color);
      setInk((now) => (sameRgb(now, next) ? now : next));
    };
    // One change is followed at once; a stream of them (an accent dragged) at most every
    // INK_READ_MS and once more at the end: each new color redraws the canvas and every blur over it.
    const follow = (): void => {
      if (timer !== undefined) return;
      const wait = last + INK_READ_MS - performance.now();
      if (wait <= 0) read();
      else timer = setTimeout(read, wait);
    };
    read();
    const observer = new MutationObserver(follow);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style', 'class'],
    });
    // The element's color carries a one-millisecond transition: any change of it, from anywhere, ends here.
    element.addEventListener('transitionend', follow);
    return () => {
      observer.disconnect();
      element.removeEventListener('transitionend', follow);
      clearTimeout(timer);
    };
  }, [color]);

  const config = useMemo<BackdropConfig | undefined>(() => {
    if (box === undefined || ink === undefined || box.width === 0 || box.height === 0) {
      return undefined;
    }
    return {
      cols: cellsFor(box.width, cell),
      rows: cellsFor(box.height, cell),
      cell,
      zones: clearZones.slice(0, MAX_ZONES).map((zone) => ({
        x: zone.x / cell,
        y: zone.y / cell,
        width: zone.width / cell,
        height: zone.height / cell,
      })),
      color: ink,
    };
  }, [box, ink, cell, clearZones]);
  const latest = useLatest(config);
  const measured = config !== undefined;

  // It appears a moment after the empty state settled: nothing is created before.
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), BACKDROP_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  // The session: a canvas and its worker, created once and released on the way out.
  useEffect(() => {
    const target = layer.current;
    const first = latest.current;
    if (!armed || !measured || target === null || first === undefined) return;
    const made = new BackdropSession(target, first, software || contextLost, {
      onReady: (renderer: Renderer) => {
        root.current?.setAttribute('data-renderer', renderer);
        setPhase((now) => (now === 'waiting' ? 'shown' : now));
      },
      onLost: () => setContextLost(true),
      onFrames: (count) => root.current?.setAttribute('data-frames', String(count)),
    });
    session.current = made;
    // A new session starts stopped.
    running.current = false;
    setOpened((count) => count + 1);
    return () => {
      made.dispose();
      if (session.current === made) session.current = undefined;
      running.current = false;
    };
  }, [armed, measured, software, contextLost, latest]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new session needs the current configuration too
  useEffect(() => {
    if (config !== undefined) session.current?.configure(config);
  }, [config, opened]);

  // The first frame fades in still; it starts to move when the fade is over.
  useEffect(() => {
    if (phase !== 'shown') return;
    const timer = setTimeout(
      () => setPhase((now) => (now === 'shown' ? 'settled' : now)),
      BACKDROP_FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  // Everything that can stop it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new session has to be told whether to run
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const container = hostOf(element);
    const html = document.documentElement;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    // Reduced motion: the system's, or Appearance → Reduced motion (`data-motion`).
    const reduced = (): boolean => motion.matches || html.dataset.motion === 'reduce';
    const state: { -readonly [K in keyof Conditions]: Conditions[K] } = {
      windowVisible: html.dataset.window !== 'hidden',
      windowFocused: document.hasFocus(),
      onScreen: true,
      covered: false,
      reducedMotion: reduced(),
      onBattery: false,
      paused,
      settled: phase === 'settled',
    };
    let disposed = false;
    // Anything drawn over the middle of the backdrop (a dialog, a menu) holds it still. Nothing
    // reports that without asking for frames of its own, which a hidden window cannot give, so
    // the middle is looked at: twice a second, and at once when something joins or leaves the
    // top of the document, where such things live. Only while the backdrop could be running.
    let watch: ReturnType<typeof setInterval> | undefined;
    const look = (): void => {
      const covered = coveredAt(element, container);
      if (covered === state.covered) return;
      state.covered = covered;
      apply();
    };
    const apply = (): void => {
      if (disposed) return;
      const watching = shouldRun({ ...state, covered: false });
      if (watching && watch === undefined) {
        watch = setInterval(look, LOOK_MS);
        state.covered = coveredAt(element, container);
      }
      if (!watching && watch !== undefined) {
        clearInterval(watch);
        watch = undefined;
      }
      const run = shouldRun(state);
      element.setAttribute('data-running', String(run));
      element.setAttribute('data-stopped-by', stopReasons(state).join(' '));
      if (run === running.current) return;
      running.current = run;
      if (!run) element.setAttribute('data-frames', '0');
      session.current?.run(run);
    };
    const offVisibility = onWindowVisibility((visibility) => {
      state.windowVisible = visibility === 'visible';
      apply();
    });
    const focus = (): void => {
      state.windowFocused = true;
      apply();
    };
    const blur = (): void => {
      state.windowFocused = false;
      apply();
    };
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    const offScreen = watchOnScreen(element, (onScreen) => {
      state.onScreen = onScreen;
      apply();
    });
    const reduce = (): void => {
      state.reducedMotion = reduced();
      apply();
    };
    motion.addEventListener('change', reduce);
    const setting = new MutationObserver(reduce);
    setting.observe(html, { attributes: true, attributeFilter: ['data-motion'] });
    const layers = new MutationObserver(() => {
      if (watch !== undefined) look();
    });
    layers.observe(document.body, { childList: true });
    let battery: Battery | undefined;
    const charge = (): void => {
      state.onBattery = battery !== undefined && !battery.charging;
      apply();
    };
    const power = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    power
      .getBattery?.()
      .then((found) => {
        if (disposed) return;
        battery = found;
        found.addEventListener('chargingchange', charge);
        charge();
      })
      .catch(() => undefined);
    apply();
    return () => {
      disposed = true;
      offVisibility();
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', blur);
      offScreen();
      motion.removeEventListener('change', reduce);
      setting.disconnect();
      layers.disconnect();
      if (watch !== undefined) clearInterval(watch);
      battery?.removeEventListener('chargingchange', charge);
    };
  }, [phase, paused, opened]);

  // A swell for a press on the background. The press is heard on the
  // window: the empty thread lays its content beside the backdrop's layer, not inside it, so a
  // press there never passes through the backdrop's own container. It counts inside the
  // backdrop's box, in the app's own page (not in a menu or a dialog over it).
  useEffect(() => {
    const element = root.current;
    if (!interactive || phase !== 'settled' || element === null) return;
    const cellAt = (event: PointerEvent): readonly [number, number] => {
      const rect = element.getBoundingClientRect();
      return [(event.clientX - rect.left) / cell, (event.clientY - rect.top) / cell];
    };
    const press = (event: PointerEvent): void => {
      if (!running.current || event.button !== 0 || !onBackground(event)) return;
      if (!(event.target instanceof Element) || event.target.closest('#root') === null) return;
      const rect = element.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX < rect.right &&
        event.clientY >= rect.top &&
        event.clientY < rect.bottom;
      if (inside) session.current?.wave(cellAt(event));
    };
    window.addEventListener('pointerdown', press, { passive: true });
    return () => window.removeEventListener('pointerdown', press);
  }, [phase, cell, interactive]);

  // The way out: a ring leaves the composer and takes the light with it; still, it simply fades.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the moment `leaving` turns true matters
  useEffect(() => {
    if (!leaving) return;
    let cancelled = false;
    const finish = (): void => {
      if (cancelled) return;
      session.current?.dispose();
      session.current = undefined;
      running.current = false;
      setPhase('gone');
      gone.current?.();
    };
    const live = session.current;
    const now = latest.current;
    if (live !== undefined && now !== undefined && running.current) {
      const origin = now.zones.at(-1);
      const from: readonly [number, number] =
        origin === undefined
          ? [now.cols / 2, now.rows * 0.7]
          : [origin.x + origin.width / 2, origin.y + origin.height / 2];
      void live.dissolve(from, BACKDROP_DISSOLVE_MS * (slow ? 6 : 1)).then(finish);
      return () => {
        cancelled = true;
      };
    }
    setPhase((state) => (state === 'gone' ? state : 'leaving'));
    const timer = setTimeout(finish, phase === 'waiting' ? 0 : BACKDROP_DISSOLVE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [leaving]);

  if (phase === 'gone') return null;
  const style = {
    '--motif-level': levelOf(phase, intensity, calm),
    '--motif-cell': `${cell}px`,
    '--motif-cols': config?.cols ?? 1,
    '--motif-rows': config?.rows ?? 1,
  } as CSSProperties;
  return (
    <div
      ref={root}
      className="motif-backdrop"
      data-kind="glow"
      data-color={color}
      data-phase={phase}
      aria-hidden="true"
      style={style}
    >
      <div ref={layer} className="motif-backdrop-layer" />
    </div>
  );
}
