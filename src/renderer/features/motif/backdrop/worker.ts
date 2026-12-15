/// <reference lib="webworker" />
/**
 * Draws the backdrop on an offscreen canvas, off the main thread: one small
 * frame (a pixel per dot cell) at most twenty-four times a second, and nothing
 * at all while stopped. WebGL when there is one, software otherwise.
 */
import { reachOf } from './math.ts';
import {
  type BackdropConfig,
  FRAME_RATE,
  type FromWorker,
  REST_FRAME_RATE,
  type Renderer,
  SOFTWARE_FRAME_RATE,
  SOFTWARE_REST_FRAME_RATE,
  type ToWorker,
} from './protocol.ts';
import { MAX_WAVES, MAX_ZONES, type Moment, type Scene, TUNING, type Wave } from './scene.ts';
import { FRAGMENT_SHADER, VERTEX_SHADER } from './shaders.ts';
import { SoftwareRenderer } from './software.ts';

/** How long after the pointer last moved the dots keep the full rate. */
const POINTER_LINGER_MS = 700;

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (message: FromWorker): void => scope.postMessage(message);

let canvas: OffscreenCanvas | undefined;
let config: BackdropConfig | undefined;

let gl: WebGLRenderingContext | null = null;
let program: WebGLProgram | null = null;
let uniforms = new Map<string, WebGLUniformLocation | null>();
let context2d: OffscreenCanvasRenderingContext2D | null = null;
let pixels: ImageData | undefined;
/** What the software path keeps of the current configuration. */
let software: SoftwareRenderer | undefined;
let lost = false;

let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The clock of the dots: it only advances while frames are drawn. */
let clock = 0;
let lastFrame = 0;
let pointer: readonly [number, number] | undefined;
/** When the pointer last moved. */
let pointerAt = Number.NEGATIVE_INFINITY;
let pointerX = 0;
let pointerY = 0;
let light = 0;
/** The waves still crossing: where each started, in cells, and when (performance time). */
let waves: { readonly x: number; readonly y: number; readonly at: number }[] = [];
let dissolveAt = -1;
let dissolveMs = 0;
let originX = 0;
let originY = 0;
let drawn = 0;
let reported = 0;

function renderer(): Renderer {
  return gl === null ? 'software' : 'webgl';
}

function sceneOf(current: BackdropConfig): Scene {
  return {
    cols: current.cols,
    rows: current.rows,
    cell: current.cell,
    zones: current.zones.slice(0, MAX_ZONES),
  };
}

function momentAt(now: number): Moment {
  const dissolve = dissolveAt < 0 ? 0 : Math.min(1, (now - dissolveAt) / dissolveMs);
  return {
    time: clock,
    pointerX,
    pointerY,
    light,
    waves: waves.map((wave): Wave => ({ x: wave.x, y: wave.y, age: (now - wave.at) / 1000 })),
    dissolve,
    originX,
    originY,
  };
}

function compile(context: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = context.createShader(type);
  if (shader === null) return null;
  context.shaderSource(shader, source);
  context.compileShader(shader);
  if (context.getShaderParameter(shader, context.COMPILE_STATUS) !== true) {
    context.deleteShader(shader);
    return null;
  }
  return shader;
}

/** Builds the program once. Returns false when the driver refuses it. */
function build(context: WebGLRenderingContext): boolean {
  if (program !== null) return true;
  const vertex = compile(context, context.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(context, context.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (vertex === null || fragment === null) return false;
  const next = context.createProgram();
  context.attachShader(next, vertex);
  context.attachShader(next, fragment);
  context.bindAttribLocation(next, 0, 'aCorner');
  context.linkProgram(next);
  context.deleteShader(vertex);
  context.deleteShader(fragment);
  if (context.getProgramParameter(next, context.LINK_STATUS) !== true) {
    context.deleteProgram(next);
    return false;
  }
  program = next;
  uniforms = new Map();
  // biome-ignore lint/correctness/useHookAtTopLevel: a WebGL call, not a React hook
  context.useProgram(next);
  return true;
}

function uniform(context: WebGLRenderingContext, name: string): WebGLUniformLocation | null {
  let location = uniforms.get(name);
  if (location === undefined && program !== null) {
    location = context.getUniformLocation(program, name);
    uniforms.set(name, location);
  }
  return location ?? null;
}

function startWebgl(target: OffscreenCanvas): boolean {
  const context = target.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  });
  if (context === null) return false;
  gl = context;
  target.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost = true;
    stop();
    send({ type: 'lost' });
  });
  const corners = context.createBuffer();
  context.bindBuffer(context.ARRAY_BUFFER, corners);
  // One triangle that covers the whole canvas.
  context.bufferData(
    context.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    context.STATIC_DRAW,
  );
  context.enableVertexAttribArray(0);
  context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);
  context.disable(context.BLEND);
  context.disable(context.DEPTH_TEST);
  context.clearColor(0, 0, 0, 0);
  return true;
}

function drawWebgl(context: WebGLRenderingContext, current: BackdropConfig, moment: Moment): void {
  if (!build(context)) {
    // The driver refused the shader: there is nothing to show with it.
    context.clear(context.COLOR_BUFFER_BIT);
    return;
  }
  context.viewport(0, 0, current.cols, current.rows);
  context.uniform2f(uniform(context, 'uSize'), current.cols, current.rows);
  context.uniform1f(uniform(context, 'uCell'), current.cell);
  context.uniform1f(uniform(context, 'uTime'), moment.time);
  context.uniform3f(uniform(context, 'uPointer'), moment.pointerX, moment.pointerY, moment.light);
  // An unused slot is a wave of negative age: the shader skips it.
  const slots = new Float32Array(MAX_WAVES * 3).fill(-1);
  moment.waves.slice(-MAX_WAVES).forEach((wave, index) => {
    slots.set([wave.x, wave.y, wave.age], index * 3);
  });
  context.uniform3fv(uniform(context, 'uWaves[0]'), slots);
  context.uniform3f(uniform(context, 'uDissolve'), moment.dissolve, moment.originX, moment.originY);
  context.uniform1f(uniform(context, 'uReach'), reachOf(sceneOf(current), moment));
  const zones = new Float32Array(MAX_ZONES * 4);
  current.zones.slice(0, MAX_ZONES).forEach((zone, index) => {
    zones.set([zone.x, zone.y, zone.width, zone.height], index * 4);
  });
  context.uniform4fv(uniform(context, 'uZones[0]'), zones);
  const [red, green, blue] = current.color;
  context.uniform3f(uniform(context, 'uColor'), red / 255, green / 255, blue / 255);
  context.clear(context.COLOR_BUFFER_BIT);
  context.drawArrays(context.TRIANGLES, 0, 3);
}

function drawSoftware(current: BackdropConfig, moment: Moment): void {
  if (context2d === null) return;
  if (pixels === undefined || pixels.width !== current.cols || pixels.height !== current.rows) {
    pixels = context2d.createImageData(current.cols, current.rows);
  }
  software ??= new SoftwareRenderer(sceneOf(current));
  software.draw(moment, current.color, pixels.data);
  context2d.putImageData(pixels, 0, 0);
}

function draw(now: number): void {
  if (canvas === undefined || config === undefined || lost) return;
  if (canvas.width !== config.cols || canvas.height !== config.rows) {
    canvas.width = config.cols;
    canvas.height = config.rows;
  }
  const moment = momentAt(now);
  if (gl !== null) drawWebgl(gl, config, moment);
  else drawSoftware(config, moment);
  drawn++;
}

function stop(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

/** True while something on the canvas still has to move. */
function moving(): boolean {
  return dissolveAt >= 0 || (running && config !== undefined);
}

function schedule(): void {
  if (timer !== undefined || lost) return;
  if (!moving()) return;
  const now = performance.now();
  // The full rate while something answers the person, a third of it while the dots only breathe.
  const lively =
    dissolveAt >= 0 ||
    waves.length > 0 ||
    now - pointerAt < POINTER_LINGER_MS ||
    (pointer === undefined && light > 0.02);
  let rate = lively ? FRAME_RATE : REST_FRAME_RATE;
  // A dissolve is short: it is drawn at the full rate even in software.
  if (gl === null && dissolveAt < 0) {
    rate = lively ? SOFTWARE_FRAME_RATE : SOFTWARE_REST_FRAME_RATE;
  }
  timer = setTimeout(tick, Math.max(0, lastFrame + 1000 / rate - now));
}

function tick(): void {
  timer = undefined;
  const now = performance.now();
  const elapsed = Math.min(0.25, (now - lastFrame) / 1000);
  lastFrame = now;
  if (running) {
    clock += elapsed;
    // The light follows the pointer with a little delay, and fades when it leaves.
    const target = pointer === undefined ? 0 : 1;
    light += (target - light) * Math.min(1, elapsed * 5);
    if (pointer !== undefined) {
      const pull = light < 0.05 ? 1 : Math.min(1, elapsed * 9);
      pointerX += (pointer[0] - pointerX) * pull;
      pointerY += (pointer[1] - pointerY) * pull;
    }
    waves = waves.filter((wave) => (now - wave.at) / 1000 < TUNING.waveLife);
  }
  draw(now);
  if (dissolveAt >= 0 && now - dissolveAt >= dissolveMs) {
    dissolveAt = -1;
    running = false;
    send({ type: 'gone' });
    return;
  }
  if (now - reported >= 1000) {
    send({ type: 'frames', count: drawn });
    drawn = 0;
    reported = now;
  }
  schedule();
}

/** One frame now, outside the loop: for the first frame and for a change while stopped. */
function still(): void {
  draw(performance.now());
}

function release(): void {
  stop();
  if (gl !== null) {
    if (program !== null) gl.deleteProgram(program);
    // Hand the context back at once, without waiting for the collector.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  gl = null;
  program = null;
  context2d = null;
  pixels = undefined;
  software = undefined;
  canvas = undefined;
  config = undefined;
  waves = [];
}

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.type) {
    case 'init': {
      canvas = message.canvas;
      config = message.config;
      if (message.software || !startWebgl(canvas)) {
        gl = null;
        context2d = canvas.getContext('2d');
      }
      lastFrame = performance.now();
      reported = lastFrame;
      still();
      send({ type: 'ready', renderer: renderer() });
      break;
    }
    case 'config':
      config = message.config;
      software = undefined;
      if (timer === undefined) still();
      break;
    case 'run':
      running = message.running;
      if (running) {
        lastFrame = performance.now();
        schedule();
      } else if (dissolveAt < 0) {
        stop();
        // A wave that was crossing when it stopped does not wait to finish later.
        waves = [];
      }
      break;
    case 'pointer':
      // In software the light under the pointer would cost a pass over every cell: it stays off.
      if (gl === null) break;
      pointer = message.at;
      pointerAt = performance.now();
      break;
    case 'wave':
      if (running) {
        const [x, y] = message.at;
        waves = [...waves, { x, y, at: performance.now() }].slice(-MAX_WAVES);
        // A press while the dots rest: the next frame comes at the full rate, not a rest frame later.
        stop();
        schedule();
      }
      break;
    case 'dissolve':
      [originX, originY] = message.origin;
      dissolveMs = message.ms;
      dissolveAt = performance.now();
      lastFrame = dissolveAt;
      stop();
      schedule();
      break;
    case 'lose':
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      break;
    case 'dispose':
      release();
      send({ type: 'disposed' });
      scope.close();
      break;
  }
};
