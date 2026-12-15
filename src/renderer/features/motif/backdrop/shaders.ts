/**
 * The backdrop's fragment shader: `math.ts` in GLSL, one fragment per grain
 * cell. Keep the two in step.
 */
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
uniform vec3 uWaves[${MAX_WAVES}];
uniform vec3 uDissolve;
uniform float uReach;
uniform vec4 uZones[${MAX_ZONES}];
uniform vec3 uColor;

float lattice(vec2 point, float layer) {
  return fract(sin(point.x * 12.37 + point.y * 47.61 + layer * 71.13) * 9173.31);
}

float valueNoise(vec2 at, float layer) {
  vec2 i = floor(at);
  vec2 f = at - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float top = mix(lattice(i, layer), lattice(i + vec2(1.0, 0.0), layer), u.x);
  float bottom = mix(lattice(i + vec2(0.0, 1.0), layer), lattice(i + vec2(1.0, 1.0), layer), u.x);
  return mix(top, bottom, u.y);
}

float cloudAt(vec2 pixel) {
  return 0.62 * valueNoise(pixel / ${number(TUNING.cloud)}, 0.0)
    + 0.38 * valueNoise(pixel / ${number(TUNING.cloudFine)} + vec2(17.1, 9.2), 1.0);
}

float fieldAt(vec2 cell) {
  vec2 box = uSize * uCell;
  vec2 pixel = (cell + 0.5) * uCell;
  float span = length(pixel - vec2(${number(TUNING.anchorX)}, ${number(TUNING.anchorY)}) * box) / length(box);
  float fall = span / ${number(TUNING.reach)};
  return min(1.0, exp(-fall * fall) * (0.55 + 0.9 * cloudAt(pixel)));
}

float openness(vec2 cell) {
  float open = 1.0;
  vec2 at = cell + 0.5;
  for (int index = 0; index < ${MAX_ZONES}; index++) {
    vec4 zone = uZones[index];
    if (zone.z <= 0.0) continue;
    vec2 away = max(max(zone.xy - at, vec2(0.0)), at - (zone.xy + zone.zw));
    open *= smoothstep(0.0, ${number(TUNING.feather)}, length(away) * uCell);
  }
  return ${number(TUNING.zoneKeep)} + ${number(1 - TUNING.zoneKeep)} * open;
}

float threshold(vec2 cell) {
  vec3 p = fract(vec3(cell.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float swells(vec2 cell) {
  float sum = 0.0;
  for (int index = 0; index < ${MAX_WAVES}; index++) {
    vec3 wave = uWaves[index];
    if (wave.z < 0.0 || wave.z >= ${number(TUNING.swellLife)}) continue;
    float life = wave.z / ${number(TUNING.swellLife)};
    float open = 1.0 - pow(1.0 - life, 3.0);
    float radius = ${number(TUNING.swellFrom)} + ${number(TUNING.swellTo - TUNING.swellFrom)} * open;
    float rise = smoothstep(0.0, ${number(TUNING.swellRise)}, wave.z);
    float span = length(cell + 0.5 - wave.xy) * uCell / radius;
    sum += ${number(TUNING.swellGain)} * rise * (1.0 - life) * (1.0 - life) * exp(-span * span);
  }
  return sum;
}

void main() {
  vec2 cell = vec2(floor(gl_FragCoord.x), uSize.y - 1.0 - floor(gl_FragCoord.y));
  float open = openness(cell);
  float alpha = 0.0;
  if (open > 0.0) {
    float level = min(1.0, fieldAt(cell) + swells(cell));
    if (uDissolve.x > 0.0) {
      float span = length(cell - uDissolve.yz);
      float front = uDissolve.x * (uReach + 4.0);
      float ring = (span - front) / 2.5;
      level = span < front ? 0.0 : min(1.0, level * (1.0 + 0.6 * exp(-ring * ring)));
    }
    float grain = min(1.0, floor(level * ${number(TUNING.levels)} + threshold(cell)) / ${number(TUNING.levels)});
    alpha = open * (${number(TUNING.grain)} * grain + ${number(Math.round((1 - TUNING.grain) * 100) / 100)} * level);
  }
  gl_FragColor = vec4(uColor * alpha, alpha);
}
`;
