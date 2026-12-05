/**
 * Draws every face on screen from one shared ticker. A face is a small canvas;
 * it is redrawn only when something about it changes: thirty times a second
 * while a pose eases, twelve while a loop runs, and a few frames for a blink.
 * A face that is off screen, or any face while the window is hidden, costs
 * nothing: the ticker does not even keep a timer when no face needs a frame.
 */
import { onWindowVisibility } from '../../../lib/visibility';
import type { GridLayout } from '../grid';
import { watchOnScreen } from '../on-screen';
import { generateFace, gridFor } from './generate';
import {
  applyLoop,
  BLINK_FRAMES,
  BLOOM_MS,
  BODY_ALPHA,
  bloom,
  type DotPose,
  FALL_MS,
  type FaceModel,
  type FaceState,
  FRAME_MS,
  fall,
  loops,
  modelOf,
  nextBlink,
  SPRING_MS,
  softSpring,
  stillPose,
  toneOf,
} from './poses';

type Rgb = readonly [number, number, number];

const EASE_MS = 1000 / 30;
/** How far, in grid cells, the eyes turn toward the pointer; the body follows a little. */
const LOOK_REACH = 0.34;
const BODY_FOLLOWS = 0.2;

let probe: CanvasRenderingContext2D | null | undefined;
const parsed = new Map<string, Rgb>();

/** Any CSS color to numbers, through a one-pixel canvas. */
function toRgb(css: string): Rgb {
  const known = parsed.get(css);
  if (known !== undefined) return known;
  if (probe === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    probe = canvas.getContext('2d', { willReadFrequently: true });
  }
  let color: Rgb = [128, 128, 128];
  if (probe) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [r = 128, g = 128, b = 128] = probe.getImageData(0, 0, 1, 1).data;
    color = [r, g, b];
  }
  if (parsed.size > 256) parsed.clear();
  parsed.set(css, color);
  return color;
}

/** The share of the disc the grid spans: the generator keeps dots clear of the corners. */
const FILL = 0.86;
/** The share of the pitch a dot takes. */
const DUTY = 0.68;

/**
 * The layout of a face's dots inside its disc, on device pixels. Pitch and
 * dot are whole pixels so every dot looks the same; small dots also sit on
 * whole pixels, at the cost of half a pixel of centering.
 */
export function faceLayout(pixels: number, grid: number): GridLayout {
  const pitch = Math.max(2, Math.floor((pixels * FILL) / (grid - 1 + DUTY)));
  const dot = Math.max(1, Math.min(pitch - 1, Math.round(pitch * DUTY)));
  const edge = (pixels - (grid - 1) * pitch - dot) / 2;
  const x = pitch < 6 ? Math.floor(edge) : edge;
  return { pitch, dot, x, y: x };
}

export interface FaceSetup {
  readonly seed: string;
  readonly size: number;
  readonly state: FaceState;
}

const faces = new Set<FaceInstance>();
let timer: ReturnType<typeof setTimeout> | undefined;
let timerAt = Number.POSITIVE_INFINITY;
let windowShown = true;
let reduced = false;
let wired = false;
let frames = 0;

/** Counters for the dev page and the measurements. */
export function faceEngineStats(): { faces: number; awake: number; frames: number } {
  let awake = 0;
  for (const face of faces) if (face.onScreen) awake++;
  return { faces: faces.size, awake, frames };
}

function wire(): void {
  if (wired) return;
  wired = true;
  windowShown = document.documentElement.dataset.window !== 'hidden';
  onWindowVisibility((visibility) => {
    windowShown = visibility === 'visible';
    if (windowShown) refreshAll();
    else stop();
  });
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  reduced = motion.matches;
  motion.addEventListener('change', () => {
    reduced = motion.matches;
    refreshAll();
  });
  // Theme and accent live on the root element: when it changes, colors may have.
  new MutationObserver(refreshAll).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'style', 'class'],
  });
  let ratio = window.devicePixelRatio;
  window.addEventListener('resize', () => {
    if (window.devicePixelRatio === ratio) return;
    ratio = window.devicePixelRatio;
    for (const face of faces) face.resize();
    refreshAll();
  });
}

function refreshAll(): void {
  for (const face of faces) face.invalidate();
  wake(0);
}

function stop(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  timerAt = Number.POSITIVE_INFINITY;
}

/** Makes sure the ticker runs at `at` (a `performance.now()` time) or sooner. */
function wake(at: number): void {
  if (!windowShown) return;
  if (timer !== undefined && timerAt <= at) return;
  stop();
  timerAt = at;
  timer = setTimeout(tick, Math.max(0, at - performance.now()));
}

function tick(): void {
  timer = undefined;
  timerAt = Number.POSITIVE_INFINITY;
  if (!windowShown) return;
  const now = performance.now();
  let next = Number.POSITIVE_INFINITY;
  for (const face of faces) {
    if (!face.onScreen) continue;
    if (face.due <= now + 1) face.frame(now);
    if (face.due < next) next = face.due;
  }
  if (next !== Number.POSITIVE_INFINITY) wake(next);
}

export class FaceInstance {
  onScreen = false;
  /** When this face next needs a frame. */
  due = Number.POSITIVE_INFINITY;

  private readonly host: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  private readonly unwatch: () => void;
  private setup: FaceSetup | undefined;
  private model: FaceModel | undefined;
  private layout: GridLayout = { pitch: 1, dot: 1, x: 0, y: 0 };
  private pixels = 0;
  private colors: { own: Rgb; warn: Rgb; bad: Rgb } | undefined;
  /** Poses as last drawn and as they were when the state last changed. */
  private shown: DotPose[] = [];
  private from: DotPose[] = [];
  private fromTone: Rgb = [0, 0, 0];
  private since = 0;
  private drawn = false;
  private blinkAt = Number.POSITIVE_INFINITY;
  private blinkFrame = -1;
  private blinks = 0;
  private lookX = 0;
  private lookY = 0;
  private lookToX = 0;
  private lookToY = 0;

  constructor(host: HTMLElement, canvas: HTMLCanvasElement) {
    wire();
    this.host = host;
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    faces.add(this);
    this.unwatch = watchOnScreen(host, (onScreen) => {
      this.onScreen = onScreen;
      if (!onScreen) {
        this.due = Number.POSITIVE_INFINITY;
        return;
      }
      // Whatever changed while it was away is simply there when it returns.
      this.settle();
      this.invalidate();
      wake(0);
    });
  }

  dispose(): void {
    this.unwatch();
    faces.delete(this);
  }

  configure(setup: FaceSetup): void {
    const previous = this.setup;
    this.setup = setup;
    if (previous === undefined || previous.seed !== setup.seed || previous.size !== setup.size) {
      this.resize();
      this.settle();
    } else if (previous.state !== setup.state) {
      this.change(previous.state);
    }
    this.invalidate();
    wake(0);
  }

  /** Rebuilds the model and the backing store for the current size and pixel ratio. */
  resize(): void {
    const setup = this.setup;
    if (setup === undefined) return;
    const pixels = Math.max(1, Math.round(setup.size * window.devicePixelRatio));
    const grid = gridFor(setup.size);
    this.model = modelOf(generateFace(setup.seed, grid), setup.seed);
    this.layout = faceLayout(pixels, grid);
    this.pixels = pixels;
    if (this.canvas.width !== pixels) {
      this.canvas.width = pixels;
      this.canvas.height = pixels;
    }
    this.shown = this.model.dots.map(() => ({ x: 0, y: 0, alpha: 0, scale: 1, tint: 0 }));
    this.from = this.model.dots.map(() => ({ x: 0, y: 0, alpha: 0, scale: 1, tint: 0 }));
    this.drawn = false;
  }

  /** Colors are read again and the face is redrawn at the next tick. */
  invalidate(): void {
    this.colors = undefined;
    if (this.onScreen) this.due = 0;
  }

  /** The pointer is over the face, at this offset from its center (-1 to 1). */
  look(x: number, y: number): void {
    this.lookToX = Math.max(-1, Math.min(1, x)) * LOOK_REACH;
    this.lookToY = Math.max(-1, Math.min(1, y)) * LOOK_REACH;
    if (this.onScreen && !reduced) {
      this.due = Math.min(this.due, performance.now());
      wake(this.due);
    }
  }

  /** One blink now, unless the face has no eyes to blink in its state. */
  blink(): void {
    const state = this.setup?.state;
    if (reduced || !this.onScreen || state === 'asleep' || state === 'failed') return;
    if (this.blinkFrame >= 0) return;
    this.blinkFrame = 0;
    this.due = Math.min(this.due, performance.now());
    wake(this.due);
  }

  /** Jumps to the settled pose of the current state, with no easing. */
  private settle(): void {
    const { model, setup } = this;
    if (model === undefined || setup === undefined) return;
    this.since = performance.now() - SPRING_MS - FALL_MS - BLOOM_MS;
    this.from.forEach((pose, index) => {
      stillPose(model, setup.state, index, pose);
    });
    this.blinkFrame = -1;
    this.blinkAt = performance.now() + nextBlink(model, this.blinks);
  }

  /** The state changed: ease from what is on screen now. */
  private change(previous: FaceState): void {
    const { model } = this;
    if (model === undefined) return;
    if (!this.onScreen || !this.drawn || reduced || !windowShown) {
      this.settle();
      return;
    }
    this.shown.forEach((pose, index) => {
      const from = this.from[index];
      if (from) Object.assign(from, pose);
    });
    this.fromTone = this.colors?.[toneOf(previous)] ?? this.fromTone;
    this.since = performance.now();
    this.blinkFrame = -1;
    this.blinkAt = this.since + SPRING_MS + nextBlink(model, this.blinks);
  }

  private readColors(): { own: Rgb; warn: Rgb; bad: Rgb } {
    const style = getComputedStyle(this.host);
    return {
      own: toRgb(style.color),
      warn: toRgb(style.getPropertyValue('--motif-face-warn')),
      bad: toRgb(style.getPropertyValue('--motif-face-bad')),
    };
  }

  /** Draws the face as it is at `now` and decides when it needs the next frame. */
  frame(now: number): void {
    const { model, setup, context, layout } = this;
    if (model === undefined || setup === undefined || context === null) {
      this.due = Number.POSITIVE_INFINITY;
      return;
    }
    frames++;
    this.colors ??= this.readColors();
    const colors = this.colors;
    const state = setup.state;
    const elapsed = reduced ? Number.POSITIVE_INFINITY : now - this.since;
    const eased = softSpring(elapsed);
    const within = Math.max(0, Math.min(1, eased));
    const opening = state === 'done' ? bloom(elapsed) : 0;
    const dropped = state === 'failed' ? fall(elapsed) : 1;
    // Loops step on a clock shared by every face, so they stay in rank.
    const loopTime = reduced ? 0 : Math.floor(now / FRAME_MS) * FRAME_MS;
    const middle = (model.grid - 1) / 2;

    // Idle blinks, and the one a hover asks for.
    if (!reduced && state === 'idle' && this.blinkFrame < 0 && now >= this.blinkAt) {
      this.blinkFrame = 0;
    }
    const lid = this.blinkFrame >= 0 ? (BLINK_FRAMES[this.blinkFrame] ?? 0) : 0;

    // The lean toward the pointer eases a little every frame.
    this.lookX += (this.lookToX - this.lookX) * 0.4;
    this.lookY += (this.lookToY - this.lookY) * 0.4;
    const leaning =
      Math.abs(this.lookToX - this.lookX) > 0.004 || Math.abs(this.lookToY - this.lookY) > 0.004;
    const lean = state === 'asleep' || state === 'failed' || reduced ? 0 : 1;

    context.clearRect(0, 0, this.pixels, this.pixels);
    const tone = colors[toneOf(state)];
    const radius = layout.dot / 2;
    const target: DotPose = { x: 0, y: 0, alpha: 0, scale: 1, tint: 0 };
    let lastFill = '';
    model.dots.forEach((dot, index) => {
      const from = this.from[index];
      const pose = this.shown[index];
      if (from === undefined || pose === undefined) return;
      stillPose(model, state, index, target);
      pose.x = from.x + (target.x - from.x) * eased;
      pose.y = from.y + (target.y - from.y) * eased;
      if (state === 'failed' && index === model.loose) {
        pose.y = from.y + (target.y - from.y) * dropped;
      }
      pose.alpha = from.alpha + (target.alpha - from.alpha) * within;
      pose.scale = from.scale + (target.scale - from.scale) * eased;
      pose.tint = target.tint * within;
      const fading = from.tint * (1 - within);
      if (opening > 0) {
        pose.x = middle + (pose.x - middle) * (1 + 0.16 * opening);
        pose.y = middle + (pose.y - middle) * (1 + 0.16 * opening);
        pose.scale *= 1 + 0.38 * opening;
        pose.alpha = Math.min(1, pose.alpha * (1 + 0.8 * opening));
      }
      applyLoop(model, state, index, loopTime, within, pose);
      // A blink: the eyes sink to the level of the body for a moment.
      if (dot.eye && lid > 0) pose.alpha *= 1 - lid * (1 - BODY_ALPHA);
      if (pose.alpha <= 0.004) return;

      const keep = 1 - pose.tint - fading;
      const fill = `rgb(${Math.round(colors.own[0] * keep + tone[0] * pose.tint + this.fromTone[0] * fading)} ${Math.round(
        colors.own[1] * keep + tone[1] * pose.tint + this.fromTone[1] * fading,
      )} ${Math.round(colors.own[2] * keep + tone[2] * pose.tint + this.fromTone[2] * fading)})`;
      if (fill !== lastFill) {
        context.fillStyle = fill;
        lastFill = fill;
      }
      context.globalAlpha = Math.min(1, pose.alpha);
      const turn = lean * (dot.eye ? 1 : BODY_FOLLOWS);
      const cx = layout.x + (pose.x + this.lookX * turn) * layout.pitch + radius;
      const cy = layout.y + (pose.y + this.lookY * turn) * layout.pitch + radius;
      const r = radius * pose.scale;
      if (layout.dot <= 2) {
        // Two-pixel dots are whole pixels, the same as everywhere in the family.
        context.fillRect(Math.round(cx - radius), Math.round(cy - radius), layout.dot, layout.dot);
      } else {
        context.beginPath();
        context.arc(cx, cy, r, 0, Math.PI * 2);
        context.fill();
      }
    });
    context.globalAlpha = 1;
    this.drawn = true;

    // When is the next frame?
    if (this.blinkFrame >= 0) {
      this.blinkFrame++;
      if (this.blinkFrame >= BLINK_FRAMES.length) {
        this.blinkFrame = -1;
        this.blinks++;
        this.blinkAt = now + nextBlink(model, this.blinks);
      }
    }
    const easing =
      !reduced && elapsed < Math.max(SPRING_MS, state === 'done' ? BLOOM_MS : 0, FALL_MS);
    if (easing || leaning) {
      this.due = now + EASE_MS;
    } else if (!reduced && loops(state)) {
      this.due = (Math.floor(now / FRAME_MS) + 1) * FRAME_MS;
    } else if (this.blinkFrame >= 0 || (lid > 0 && this.blinkFrame < 0)) {
      // The frame after a blink clears the eyes.
      this.due = now + FRAME_MS;
    } else if (!reduced && state === 'idle') {
      this.due = this.blinkAt;
    } else {
      this.due = Number.POSITIVE_INFINITY;
    }
  }
}
