import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import type { BackdropColor, BackdropVariant } from '../../../../shared/appearance';
import { onWindowVisibility } from '../../../lib/visibility';
import { watchOnScreen } from '../on-screen';
import { type Rgb, sameRgb, toRgb } from '../rgb';
import { dissolves } from './math';
import type { PictureId } from './pictures';
import type { BackdropConfig, Renderer } from './protocol';
import { cellSize, cellsFor, type DrawnVariant, type LuminanceMap, MAX_ZONES } from './scene';
import { BackdropSession } from './session';
import { type Conditions, shouldRun, stopReasons } from './stop';
import '../motif.css';

/** A rectangle in CSS pixels, measured from the top left corner of the backdrop. */
export interface BackdropZone {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BackdropProps {
  readonly variant: BackdropVariant;
  /** 10 to 100. */
  readonly intensity?: number;
  /** 3, 4 or 5 pixels. */
  readonly dotSize?: number;
  readonly color?: BackdropColor;
  /**
   * Where nothing may be drawn: the greeting, then the composer. The last zone
   * is where the dissolve starts.
   */
  readonly clearZones?: readonly BackdropZone[];
  /** For `picture`: one that ships with the app, or the person's own, reduced. */
  readonly picture?: PictureId | LuminanceMap;
  /** The composer has text: the backdrop calms to 60 %. */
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
  'a, button, input, textarea, select, label, summary, [contenteditable], [role="button"], [role="textbox"], [role="menuitem"], [role="option"], [tabindex]';

type Phase = 'waiting' | 'shown' | 'settled' | 'leaving' | 'gone';

/** Where the sentinel is sampled, along each side: a grid of five by five points. */
const SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9] as const;

/** True when something that does not belong to the container is drawn over the sentinel. */
function coveredAt(sentinel: Element, container: Element): boolean {
  const rect = sentinel.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  return SAMPLES.some((v) =>
    SAMPLES.some((u) => {
      const top = document.elementFromPoint(rect.left + rect.width * u, rect.top + rect.height * v);
      return top !== null && !container.contains(top);
    }),
  );
}

/**
 * The dotted background of the empty thread. Mount it inside a positioned
 * container that isolates its stacking (`isolation: isolate`): it fills the
 * container, behind everything in it. Never mount it under a blurred surface.
 */
export function Backdrop(props: BackdropProps) {
  const { variant } = props;
  if (variant === 'none') return <NoBackdrop {...props} />;
  if (variant === 'still') return <StillBackdrop {...props} />;
  return <DrawnBackdrop {...props} variant={variant} />;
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

function levelOf(phase: Phase, intensity: number, calm: boolean): number {
  if (phase !== 'shown' && phase !== 'settled') return 0;
  return (Math.min(100, Math.max(10, intensity)) / 100) * (calm ? 0.6 : 1);
}

/** A static grain: one small picture repeated by CSS, no script and no canvas. */
function StillBackdrop({
  intensity = 60,
  dotSize = 4,
  color = 'ink',
  clearZones = NO_ZONES,
  calm = false,
  leaving = false,
  onGone,
}: BackdropProps) {
  const [phase, setPhase] = useState<Phase>('waiting');
  const gone = useLatest(onGone);

  useEffect(() => {
    const timer = setTimeout(() => setPhase('shown'), BACKDROP_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!leaving) return;
    setPhase((now) => (now === 'gone' ? now : 'leaving'));
    const timer = setTimeout(() => {
      setPhase('gone');
      gone.current?.();
    }, BACKDROP_DISSOLVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, gone]);

  if (phase === 'gone') return null;
  const zone = (index: number): string | undefined => {
    const rect = clearZones[index];
    if (rect === undefined) return undefined;
    // A soft oval over the zone: the grain is taken out under it.
    const width = rect.width * 0.72 + 110;
    const height = rect.height * 0.72 + 110;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    return `radial-gradient(ellipse ${width}px ${height}px at ${x}px ${y}px, #000 55%, transparent 100%)`;
  };
  const style = {
    '--motif-level': levelOf(phase, intensity, calm),
    '--motif-zone-1': zone(0),
    '--motif-zone-2': zone(1),
  } as CSSProperties;
  return (
    <div
      className="motif-backdrop"
      data-variant="still"
      data-color={color}
      data-phase={phase}
      data-dot={Math.min(5, Math.max(3, Math.round(dotSize)))}
      aria-hidden="true"
      style={style}
    >
      <div className="motif-backdrop-layer motif-backdrop-still" />
    </div>
  );
}

interface Box {
  readonly width: number;
  readonly height: number;
}

type Battery = EventTarget & { readonly charging: boolean };

function DrawnBackdrop({
  variant,
  intensity = 60,
  dotSize = 4,
  color = 'ink',
  clearZones = NO_ZONES,
  picture = 'peaks',
  calm = false,
  leaving = false,
  onGone,
  paused = false,
  software = false,
  slow = false,
}: BackdropProps & { readonly variant: DrawnVariant }) {
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const eye = useRef<HTMLDivElement>(null);
  const session = useRef<BackdropSession | undefined>(undefined);
  const running = useRef(false);
  const [phase, setPhase] = useState<Phase>('waiting');
  const [armed, setArmed] = useState(false);
  const [box, setBox] = useState<Box | undefined>(undefined);
  const [ink, setInk] = useState<Rgb | undefined>(undefined);
  const [lightTheme, setLightTheme] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  /** Counts the sessions opened, so the effects that follow one start over with the next. */
  const [opened, setOpened] = useState(0);
  const gone = useLatest(onGone);

  const size = Math.min(5, Math.max(3, Math.round(dotSize)));
  const cell = cellSize(variant, size);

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
    const read = (): void => {
      const next = toRgb(getComputedStyle(element).color);
      setInk((now) => (sameRgb(now, next) ? now : next));
      setLightTheme(document.documentElement.dataset.theme === 'light');
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style', 'class'],
    });
    // The element's color carries a one-millisecond transition: any change of it, from anywhere, ends here.
    element.addEventListener('transitionend', read);
    return () => {
      observer.disconnect();
      element.removeEventListener('transitionend', read);
    };
  }, [color]);

  const config = useMemo<BackdropConfig | undefined>(() => {
    if (box === undefined || ink === undefined || box.width === 0 || box.height === 0) {
      return undefined;
    }
    return {
      variant,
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
      // A bundled picture is a drawing: its dots are its subject in both themes. A person's
      // picture keeps its light and dark: on a light theme the dots are its shadows.
      invert: lightTheme && typeof picture === 'object',
      ...(variant === 'picture' ? { picture } : {}),
    };
  }, [variant, box, ink, lightTheme, cell, clearZones, picture]);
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
    const sentinel = eye.current;
    if (element === null || sentinel === null) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const state: { -readonly [K in keyof Conditions]: Conditions[K] } = {
      windowVisible: document.documentElement.dataset.window !== 'hidden',
      windowFocused: document.hasFocus(),
      onScreen: true,
      covered: false,
      reducedMotion: motion.matches,
      onBattery: false,
      paused,
      settled: phase === 'settled',
    };
    let disposed = false;
    /** The observer reports the sentinel as not visible. */
    let veiled = false;
    let watch: ReturnType<typeof setInterval> | undefined;
    const look = (): void => {
      const covered = coveredAt(sentinel, container);
      if (covered === state.covered) return;
      state.covered = covered;
      apply();
    };
    const apply = (): void => {
      if (disposed) return;
      // A transformed or translucent ancestor veils the sentinel for good, and the observer then
      // has nothing more to say: while that lasts, and someone is looking, look again every second.
      const watching = veiled && state.windowVisible && state.windowFocused;
      if (watching && watch === undefined) watch = setInterval(look, 1000);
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
      state.reducedMotion = motion.matches;
      apply();
    };
    motion.addEventListener('change', reduce);
    // Anything drawn over the center of the backdrop (a dialog, a menu) hides the sentinel.
    // The observer says when its visibility changes; sampling a few points says by what.
    const container = element.parentElement ?? element;
    const cover = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1) as
          | (IntersectionObserverEntry & { isVisible?: boolean })
          | undefined;
        if (entry === undefined || entry.isVisible === undefined) return;
        veiled = entry.isIntersecting && !entry.isVisible;
        state.covered = veiled && coveredAt(sentinel, container);
        apply();
      },
      { trackVisibility: true, delay: 200 } as IntersectionObserverInit,
    );
    cover.observe(sentinel);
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
      cover.disconnect();
      if (watch !== undefined) clearInterval(watch);
      battery?.removeEventListener('chargingchange', charge);
    };
  }, [phase, paused, opened]);

  // The pointer's light, and a ripple for a click on empty space.
  useEffect(() => {
    const element = root.current;
    const container = element?.parentElement;
    if (phase !== 'settled' || element === null || container === null || container === undefined) {
      return;
    }
    let last = 0;
    const cellAt = (event: PointerEvent): readonly [number, number] => {
      const rect = element.getBoundingClientRect();
      return [(event.clientX - rect.left) / cell, (event.clientY - rect.top) / cell];
    };
    const move = (event: PointerEvent): void => {
      if (!running.current || event.timeStamp - last < 33) return;
      last = event.timeStamp;
      session.current?.pointer(cellAt(event));
    };
    const leave = (): void => session.current?.pointer(undefined);
    const press = (event: PointerEvent): void => {
      if (!running.current || event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest(INTERACTIVE) !== null) return;
      session.current?.ripple(cellAt(event));
    };
    window.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave);
    container.addEventListener('pointerdown', press);
    return () => {
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', leave);
      container.removeEventListener('pointerdown', press);
    };
  }, [phase, cell]);

  // The way out: the picture falls apart while it moves, and simply fades when it is still.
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
    if (live !== undefined && now !== undefined && running.current && dissolves(variant)) {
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
    '--motif-dot': `${variant === 'matrix' ? size / 2 : cell * 0.38}px`,
    '--motif-cols': config?.cols ?? 1,
    '--motif-rows': config?.rows ?? 1,
  } as CSSProperties;
  return (
    <>
      <div
        ref={root}
        className="motif-backdrop"
        data-variant={variant}
        data-color={color}
        data-phase={phase}
        aria-hidden="true"
        style={style}
      >
        <div ref={layer} className="motif-backdrop-layer" />
      </div>
      <div ref={eye} className="motif-backdrop-eye" aria-hidden="true" />
    </>
  );
}
