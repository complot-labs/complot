/**
 * The backdrop's fragment shaders: `math.ts` in GLSL, one fragment per dot
 * cell. Keep the two in step.
 */
import { type DrawnVariant, MAX_ZONES, TUNING } from './scene.ts';

const number = (value: number): string => (Number.isInteger(value) ? `${value}.0` : `${value}`);

export const VERTEX_SHADER = `
attribute vec2 aCorner;
void main() {
  gl_Position = vec4(aCorner, 0.0, 1.0);
}
`;

const COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uSize;
uniform float uCell;
uniform float uTime;
uniform vec3 uPointer;
uniform vec3 uRipple;
uniform vec3 uDissolve;
uniform vec4 uZones[${MAX_ZONES}];
uniform vec3 uColor;
uniform float uFeather;

float lattice(vec2 point, float layer) {
  return fract(sin(point.x * 12.37 + point.y * 47.61 + layer * 71.13) * 9173.31);
}

float corner(vec2 point, float time, float layer) {
  float phase = lattice(point, layer) * 6.2832;
  float pace = 0.5 + lattice(point, layer + 0.5);
  return 0.5 + 0.5 * sin(phase + time * pace);
}

float breathingNoise(vec2 at, float time, float layer) {
  vec2 i = floor(at);
  vec2 f = at - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float top = mix(corner(i, time, layer), corner(i + vec2(1.0, 0.0), time, layer), u.x);
  float bottom = mix(corner(i + vec2(0.0, 1.0), time, layer), corner(i + vec2(1.0, 1.0), time, layer), u.x);
  return mix(top, bottom, u.y);
}

float fieldNoise(vec2 pixel, float time) {
  vec2 at = pixel / ${number(TUNING.noise)} + vec2(time * 0.012, -time * 0.007);
  return 0.5 * breathingNoise(at, time * 0.22, 0.0)
    + 0.3 * breathingNoise(at * 2.03 + vec2(17.1, 9.2), time * 0.3, 1.0)
    + 0.2 * breathingNoise(at * 4.01 + vec2(43.7, 27.4), time * 0.41, 2.0);
}

float ditherThreshold(vec2 cell) {
  float level = 0.0;
  float weight = 16.0;
  for (int bit = 0; bit < 3; bit++) {
    vec2 b = mod(cell, 2.0);
    level += weight * (2.0 * abs(b.x - b.y) + b.y);
    weight *= 0.25;
    cell = floor(cell * 0.5);
  }
  return (level + 0.5) / 64.0;
}

float openness(vec2 cell) {
  vec2 edge = min(cell + 0.5, uSize - cell - 0.5) * uCell;
  float open = smoothstep(0.0, ${number(TUNING.vignetteX)}, edge.x)
    * smoothstep(0.0, ${number(TUNING.vignetteY)}, edge.y);
  vec2 at = cell + 0.5;
  for (int index = 0; index < ${MAX_ZONES}; index++) {
    vec4 zone = uZones[index];
    if (zone.z <= 0.0) continue;
    vec2 away = max(max(zone.xy - at, vec2(0.0)), at - (zone.xy + zone.zw));
    open *= smoothstep(0.0, uFeather, length(away) * uCell);
  }
  return open;
}

float glow(vec2 cell, float radius) {
  float span = length(cell - uPointer.xy) * uCell;
  return uPointer.z * exp(-(span * span) / (2.0 * radius * radius));
}

float ripple(vec2 cell) {
  float age = uRipple.z;
  if (age < 0.0 || age >= ${number(TUNING.rippleLife)}) return 0.0;
  float span = length(cell - uRipple.xy) * uCell;
  float ring = (span - 30.0 - age * ${number(TUNING.rippleSpeed)}) / ${number(TUNING.rippleWidth)};
  float fade = 1.0 - age / ${number(TUNING.rippleLife)};
  return 0.6 * fade * fade * exp(-ring * ring);
}

vec2 cellOf() {
  return vec2(floor(gl_FragCoord.x), uSize.y - 1.0 - floor(gl_FragCoord.y));
}
`;

const FIELD = `
void main() {
  vec2 cell = cellOf();
  float open = openness(cell);
  float alpha = 0.0;
  if (open > 0.0 && !(uDissolve.x > 0.0 && ditherThreshold(cell + vec2(3.0, 5.0)) < uDissolve.x)) {
    vec2 pixel = (cell + 0.5) * uCell;
    float noise = fieldNoise(pixel, uTime);
    float light = 0.34 * glow(cell, ${number(TUNING.lightField)});
    float density = (smoothstep(0.4, 0.78, noise) * 0.86 + light + ripple(cell)) * open;
    if (density > ditherThreshold(cell)) alpha = 0.55 + 0.45 * min(1.0, density);
  }
  gl_FragColor = vec4(uColor * alpha, alpha);
}
`;

const MATRIX = `
uniform float uReach;

void main() {
  vec2 cell = cellOf();
  float open = openness(cell);
  float alpha = 0.0;
  if (open > 0.0) {
    vec2 pixel = (cell + 0.5) * uCell;
    float noise = fieldNoise(pixel * 0.55, uTime * 1.6);
    float breath = smoothstep(0.34, 0.74, noise);
    float light = glow(cell, ${number(TUNING.lightMatrix)});
    float level = 0.16 + 0.84 * min(1.0, breath * breath * 0.8 + light * 0.9 + ripple(cell) * 1.6);
    if (uDissolve.x > 0.0) {
      float span = length(cell - uDissolve.yz);
      float front = uDissolve.x * (uReach + 4.0);
      float ring = (span - front) / 2.5;
      level = span < front ? 0.0 : min(1.0, level + 0.7 * exp(-ring * ring));
    }
    alpha = level * open;
  }
  gl_FragColor = vec4(uColor * alpha, alpha);
}
`;

const PICTURE = `
uniform sampler2D uPicture;
uniform sampler2D uStipple;
uniform vec2 uFit;
uniform float uStippleSize;
uniform float uInvert;

void main() {
  vec2 cell = cellOf();
  float open = openness(cell);
  float alpha = 0.0;
  if (open > 0.0) {
    vec2 at = 0.5 + ((cell + 0.5) / uSize - 0.5) * uFit;
    float tone = texture2D(uPicture, at).r;
    float ink = mix(tone, 1.0 - tone, uInvert);
    float light = 0.16 * glow(cell, ${number(TUNING.lightField)});
    float density = (smoothstep(0.14, 0.9, ink) + light + ripple(cell) * 0.6) * open;
    float rank = texture2D(uStipple, (mod(cell, uStippleSize) + 0.5) / uStippleSize).r;
    float threshold = (rank * 255.0 + 0.5) / 256.0;
    float sway = 0.03 * sin(uTime * 0.9 + lattice(cell, 3.0) * 6.2832);
    if (density > fract(threshold + sway + 1.0)) alpha = 1.0;
  }
  gl_FragColor = vec4(uColor * alpha, alpha);
}
`;

export const FRAGMENT_SHADERS: Readonly<Record<DrawnVariant, string>> = {
  field: COMMON + FIELD,
  matrix: COMMON + MATRIX,
  picture: COMMON + PICTURE,
};
