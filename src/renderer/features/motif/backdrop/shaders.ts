/**
 * The backdrop's fragment shader: `math.ts` in GLSL, one fragment per dot
 * cell. Keep the two in step.
 */
import { BREATH_PACE, BREATH_STRETCH } from './math.ts';
import { MAX_WAVES, MAX_ZONES, TUNING } from './scene.ts';

const number = (value: number): string => (Number.isInteger(value) ? `${value}.0` : `${value}`);

export const VERTEX_SHADER = `
attribute vec2 aCorner;
void main() {
  gl_Position = vec4(aCorner, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uSize;
uniform float uCell;
uniform float uTime;
uniform vec3 uPointer;
uniform vec3 uWaves[${MAX_WAVES}];
uniform vec3 uDissolve;
uniform float uReach;
uniform vec4 uZones[${MAX_ZONES}];
uniform vec3 uColor;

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

float openness(vec2 cell) {
  vec2 edge = min(cell + 0.5, uSize - cell - 0.5) * uCell;
  float open = smoothstep(0.0, ${number(TUNING.vignetteX)}, edge.x)
    * smoothstep(0.0, ${number(TUNING.vignetteY)}, edge.y);
  vec2 at = cell + 0.5;
  for (int index = 0; index < ${MAX_ZONES}; index++) {
    vec4 zone = uZones[index];
    if (zone.z <= 0.0) continue;
    vec2 away = max(max(zone.xy - at, vec2(0.0)), at - (zone.xy + zone.zw));
    open *= smoothstep(0.0, ${number(TUNING.feather)}, length(away) * uCell);
  }
  return open;
}

float glow(vec2 cell) {
  float span = length(cell - uPointer.xy) * uCell;
  return uPointer.z * exp(-(span * span) / (2.0 * ${number(TUNING.light)} * ${number(TUNING.light)}));
}

float waves(vec2 cell) {
  float sum = 0.0;
  for (int index = 0; index < ${MAX_WAVES}; index++) {
    vec3 wave = uWaves[index];
    if (wave.z < 0.0 || wave.z >= ${number(TUNING.waveLife)}) continue;
    float offset = length(cell - wave.xy) * uCell - wave.z * ${number(TUNING.waveSpeed)};
    float fade = 1.0 - wave.z / ${number(TUNING.waveLife)};
    float ring = offset / ${number(TUNING.waveCrest)};
    float crest = exp(-ring * ring);
    float trail = offset / ${number(TUNING.waveWake)};
    float shape = offset > 0.0
      ? crest
      : ${number(TUNING.wakeShare)} * exp(-trail * trail) + ${number(Math.round((1 - TUNING.wakeShare) * 100) / 100)} * crest;
    sum += fade * fade * shape;
  }
  return sum;
}

void main() {
  vec2 cell = vec2(floor(gl_FragCoord.x), uSize.y - 1.0 - floor(gl_FragCoord.y));
  float open = openness(cell);
  float alpha = 0.0;
  if (open > 0.0) {
    vec2 pixel = (cell + 0.5) * uCell;
    float noise = fieldNoise(pixel * ${number(BREATH_STRETCH)}, uTime * ${number(BREATH_PACE)});
    float breath = smoothstep(0.34, 0.74, noise);
    float level = 0.12 + 0.88 * min(1.0, breath * breath * 0.26 + glow(cell) * 0.45 + waves(cell) * 1.3);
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
