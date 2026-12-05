/// <reference lib="webworker" />
/**
 * Draws the backdrop on an offscreen canvas, off the main thread: one small
 * frame (a pixel per dot cell) at most twenty-four times a second, and nothing
 * at all while stopped. WebGL when there is one, software otherwise.
 */
import { featherOf, makeStipple, matrixReach, STIPPLE_SIZE } from './math.ts';
import { makePicture } from './pictures.ts';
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
import { type LuminanceMap, MAX_ZONES, type Moment, type Scene, TUNING } from './scene.ts';
import { FRAGMENT_SHADERS, VERTEX_SHADER } from './shaders.ts';
import { SoftwareRenderer } from './software.ts';

/** How long after the pointer last moved the picture keeps its full rate. */
const POINTER_LINGER_MS = 700;

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (message: FromWorker): void => scope.postMessage(message);

let canvas: OffscreenCanvas | undefined;
let config: BackdropConfig | undefined;
let picture: LuminanceMap | undefined;
let pictureOf: BackdropConfig['picture'];
let stipple: Uint8Array | undefined;

let gl: WebGLRenderingContext | null = null;
let program: WebGLProgram | null = null;
let programOf: BackdropConfig['variant'] | undefined;
let uniforms = new Map<string, WebGLUniformLocation | null>();
let pictureTexture: WebGLTexture | null = null;
let stippleTexture: WebGLTexture | null = null;
let pictureUploaded: LuminanceMap | undefined;
let context2d: OffscreenCanvasRenderingContext2D | null = null;
let pixels: ImageData | undefined;
/** What the software path keeps of the current configuration. */
let software: SoftwareRenderer | undefined;
let lost = false;

let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The clock of the picture: it only advances while frames are drawn. */
let clock = 0;
let lastFrame = 0;
let pointer: readonly [number, number] | undefined;
/** When the pointer last moved. */
let pointerAt = Number.NEGATIVE_INFINITY;
let pointerX = 0;
let pointerY = 0;
let light = 0;
let rippleX = 0;
let rippleY = 0;
let rippleAt = -1;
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
    variant: current.variant,
    cols: current.cols,
    rows: current.rows,
    cell: current.cell,
    zones: current.zones.slice(0, MAX_ZONES),
    invert: current.invert,
    ...(picture === undefined ? {} : { picture }),
    ...(stipple === undefined ? {} : { stipple }),
  };
}

function momentAt(now: number): Moment {
  const dissolve = dissolveAt < 0 ? 0 : Math.min(1, (now - dissolveAt) / dissolveMs);
  return {
    time: clock,
    pointerX,
    pointerY,
    light,
    rippleX,
    rippleY,
    rippleAge: rippleAt < 0 ? -1 : (now - rippleAt) / 1000,
    dissolve,
    originX,
    originY,
  };
}

/** The picture and the stipple tile, computed the first time a picture is shown. */
function prepare(current: BackdropConfig): void {
  if (current.variant !== 'picture') return;
  stipple ??= makeStipple(STIPPLE_SIZE);
  if (current.picture === pictureOf && picture !== undefined) return;
  pictureOf = current.picture;
  picture =
    typeof current.picture === 'object' ? current.picture : makePicture(current.picture ?? 'peaks');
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

/** Builds the program of a variant. Returns false when the driver refuses it. */
function build(context: WebGLRenderingContext, variant: BackdropConfig['variant']): boolean {
  if (program !== null && programOf === variant) return true;
  const vertex = compile(context, context.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(context, context.FRAGMENT_SHADER, FRAGMENT_SHADERS[variant]);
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
  if (program !== null) context.deleteProgram(program);
  program = next;
  programOf = variant;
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

function luminanceTexture(
  context: WebGLRenderingContext,
  width: number,
  height: number,
  data: Uint8Array,
  smooth: boolean,
): WebGLTexture | null {
  const texture = context.createTexture();
  context.bindTexture(context.TEXTURE_2D, texture);
  context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
  context.texImage2D(
    context.TEXTURE_2D,
    0,
    context.LUMINANCE,
    width,
    height,
    0,
    context.LUMINANCE,
    context.UNSIGNED_BYTE,
    data,
  );
  const filter = smooth ? context.LINEAR : context.NEAREST;
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, filter);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, filter);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
  return texture;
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
  if (!build(context, current.variant)) {
    // The driver refused the shader: there is nothing to show with it.
    context.clear(context.COLOR_BUFFER_BIT);
    return;
  }
  context.viewport(0, 0, current.cols, current.rows);
  context.uniform2f(uniform(context, 'uSize'), current.cols, current.rows);
  context.uniform1f(uniform(context, 'uCell'), current.cell);
  context.uniform1f(uniform(context, 'uFeather'), featherOf(current.variant));
  context.uniform1f(uniform(context, 'uTime'), moment.time);
  context.uniform3f(uniform(context, 'uPointer'), moment.pointerX, moment.pointerY, moment.light);
  context.uniform3f(uniform(context, 'uRipple'), moment.rippleX, moment.rippleY, moment.rippleAge);
  context.uniform3f(uniform(context, 'uDissolve'), moment.dissolve, moment.originX, moment.originY);
  const zones = new Float32Array(MAX_ZONES * 4);
  current.zones.slice(0, MAX_ZONES).forEach((zone, index) => {
    zones.set([zone.x, zone.y, zone.width, zone.height], index * 4);
  });
  context.uniform4fv(uniform(context, 'uZones[0]'), zones);
  const [red, green, blue] = current.color;
  context.uniform3f(uniform(context, 'uColor'), red / 255, green / 255, blue / 255);
  if (current.variant === 'matrix') {
    context.uniform1f(uniform(context, 'uReach'), matrixReach(sceneOf(current), moment));
  }
  if (current.variant === 'picture' && picture !== undefined && stipple !== undefined) {
    if (pictureUploaded !== picture) {
      if (pictureTexture !== null) context.deleteTexture(pictureTexture);
      pictureTexture = luminanceTexture(context, picture.width, picture.height, picture.data, true);
      pictureUploaded = picture;
    }
    stippleTexture ??= luminanceTexture(context, STIPPLE_SIZE, STIPPLE_SIZE, stipple, false);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, pictureTexture);
    context.activeTexture(context.TEXTURE1);
    context.bindTexture(context.TEXTURE_2D, stippleTexture);
    context.uniform1i(uniform(context, 'uPicture'), 0);
    context.uniform1i(uniform(context, 'uStipple'), 1);
    context.uniform1f(uniform(context, 'uStippleSize'), STIPPLE_SIZE);
    context.uniform1f(uniform(context, 'uInvert'), current.invert ? 1 : 0);
    // The picture covers the canvas: the longer side is cropped.
    const sceneRatio = current.cols / current.rows;
    const mapRatio = picture.width / picture.height;
    const fitX = sceneRatio > mapRatio ? 1 : sceneRatio / mapRatio;
    const fitY = sceneRatio > mapRatio ? mapRatio / sceneRatio : 1;
    context.uniform2f(uniform(context, 'uFit'), fitX, fitY);
  }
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
  // The full rate while something answers the person, half of it while the pattern only drifts.
  const lively =
    dissolveAt >= 0 ||
    rippleAt >= 0 ||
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
    if (rippleAt >= 0 && (now - rippleAt) / 1000 >= TUNING.rippleLife) rippleAt = -1;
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
  const now = performance.now();
  draw(now);
}

function release(): void {
  stop();
  if (gl !== null) {
    if (pictureTexture !== null) gl.deleteTexture(pictureTexture);
    if (stippleTexture !== null) gl.deleteTexture(stippleTexture);
    if (program !== null) gl.deleteProgram(program);
    // Hand the context back at once, without waiting for the collector.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  gl = null;
  program = null;
  pictureTexture = null;
  stippleTexture = null;
  context2d = null;
  pixels = undefined;
  software = undefined;
  canvas = undefined;
  config = undefined;
  picture = undefined;
  stipple = undefined;
}

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.type) {
    case 'init': {
      canvas = message.canvas;
      config = message.config;
      prepare(config);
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
      prepare(config);
      if (timer === undefined) still();
      break;
    case 'run':
      running = message.running;
      if (running) {
        lastFrame = performance.now();
        schedule();
      } else if (dissolveAt < 0) {
        stop();
      }
      break;
    case 'pointer':
      // In software the light under the pointer would cost a pass over every cell: it stays off.
      if (gl === null) break;
      pointer = message.at;
      pointerAt = performance.now();
      break;
    case 'ripple':
      if (running) {
        [rippleX, rippleY] = message.at;
        rippleAt = performance.now();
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
