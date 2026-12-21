/** Things and ideas: tools, time, devices, lists, the marks of Settings. */
import { arc, box, by, type Glyph, line, path, ring, roomy, type Shape, shape, slit } from './draw';

/** A wheel of `teeth` round teeth, between two radii. */
function wheel(teeth: number, outer: number, inner: number, width: number, radius: number): Shape {
  const points: string[] = [];
  for (let tooth = 0; tooth < teeth; tooth += 1) {
    const middle = (tooth * 2 * Math.PI) / teeth;
    const spots: [number, number][] = [
      [inner, -width * 1.45],
      [outer, -width],
      [outer, width],
      [inner, width * 1.45],
    ];
    for (const [reach, off] of spots) {
      const angle = middle + off - Math.PI / 2;
      points.push(`${7.5 + reach * Math.cos(angle)} ${7.5 + reach * Math.sin(angle)}`);
    }
  }
  return shape(points.join(', '), radius);
}

/** Six teeth, the upper and the lower one level on a whole pixel. */
const COG = wheel(6, 6 / Math.cos(0.3), 4.7, 0.3, 1.1);
const HUB = ring(7.5, 7.5, 2);

const SCREEN = box(1.5, 2.5, 13.5, 10.5, 2.5);
const LID = box(2.5, 2.5, 12.5, 9.5, 2);
const PHONE = box(3.5, 1.5, 11.5, 13.5, 2);
const TABLET = box(2.5, 1.5, 12.5, 13.5, 2.5);
const PENCIL = shape('10.5 1.9 1, 13.1 4.5 1, 5.4 12.2 0.8, 1.6 13.4 0.4, 2.8 9.6 0.8', 0);
const PIN = shape('5.5 1.5 1, 9.5 1.5 1, 9.5 5.5 1, 11.5 8.5 1, 3.5 8.5 1, 5.5 5.5 1');
const BOLT = path(
  'M8.9 1.7 L2.9 8.2 C2.4 8.8 2.8 9.5 3.5 9.5 L6.5 9.5 L5.6 12.9 C5.5 13.5 6.1 13.8 6.5 13.3 L12.1 6.8 C12.6 6.2 12.2 5.5 11.5 5.5 L8.7 5.5 L9.7 2.1 C9.8 1.5 9.3 1.2 8.9 1.7 Z',
);
const SPARK = path(
  'M6.5 2.5 C6.9 6.2 7.8 7.1 11.5 7.5 C7.8 7.9 6.9 8.8 6.5 12.5 C6.1 8.8 5.2 7.9 1.5 7.5 C5.2 7.1 6.1 6.2 6.5 2.5 Z',
);
const LOBE = path(
  'M7.5 3 C7.5 1.9 6.7 1.4 5.8 1.5 C4.8 1.6 4 2.4 4 3.4 C2.8 3.7 2.1 4.8 2.5 6.1 C1.4 6.9 1.2 8.7 2.5 9.7 C2.2 11 3 12.1 4.2 12.2 C4.6 13.2 5.6 13.7 6.4 13.4 C7.1 13.2 7.5 12.6 7.5 11.8 Z',
);
const OTHER_LOBE = path(
  'M7.5 3 C7.5 1.9 8.3 1.4 9.2 1.5 C10.2 1.6 11 2.4 11 3.4 C12.2 3.7 12.9 4.8 12.5 6.1 C13.6 6.9 13.8 8.7 12.5 9.7 C12.8 11 12 12.1 10.8 12.2 C10.4 13.2 9.4 13.7 8.6 13.4 C7.9 13.2 7.5 12.6 7.5 11.8 Z',
);
const WRENCH = path(
  'M9.12 4.08 C8.89 4.31 8.89 4.69 9.12 4.92 L10.08 5.88 C10.31 6.11 10.69 6.11 10.92 5.88 L12.78 4.02 C12.98 3.82 13.3 3.88 13.37 4.15 C13.74 5.49 13.3 6.93 12.24 7.84 C11.18 8.75 9.69 8.96 8.42 8.38 L3.67 13.13 C3.17 13.62 2.37 13.62 1.87 13.13 C1.38 12.63 1.38 11.82 1.87 11.33 L6.62 6.58 C6.04 5.31 6.25 3.82 7.16 2.76 C8.07 1.7 9.51 1.26 10.85 1.63 C11.12 1.7 11.18 2.02 10.98 2.22 Z',
);
const PALETTE = path(
  'M7.5 13.5 C4.19 13.5 1.5 10.81 1.5 7.5 C1.5 4.19 4.19 1.5 7.5 1.5 C10.81 1.5 13.5 3.92 13.5 6.9 C13.5 8.56 12.16 9.9 10.5 9.9 L9.15 9.9 C8.75 9.9 8.39 10.12 8.21 10.48 C8.03 10.84 8.07 11.26 8.31 11.58 L8.49 11.82 C8.73 12.14 8.77 12.56 8.59 12.92 C8.41 13.28 8.05 13.5 7.65 13.5 Z',
);
const PAD = box(1.5, 2.5, 13.5, 12.5, 2.5);
const CRESCENT = path(
  'M13.3 8.8 C12.5 11.5 10.1 13.5 7.2 13.5 C4 13.5 1.5 11 1.5 7.8 C1.5 4.9 3.5 2.5 6.2 1.7 C5.7 2.6 5.5 3.6 5.5 4.5 C5.5 7.4 7.6 9.5 10.5 9.5 C11.4 9.5 12.4 9.3 13.3 8.8 Z',
);
const RAYS = [0, 45, 90, 135, 180, 225, 270, 315].map((bearing) => {
  const angle = (bearing * Math.PI) / 180;
  const spot = (reach: number): string =>
    `${7.5 + reach * Math.sin(angle)} ${7.5 - reach * Math.cos(angle)}`;
  return line(`${spot(5.2)}, ${spot(6.4)}`);
});
const SHELL = box(4.5, 5.5, 10.5, 13.5, 3);
/** Two rows of keys, a pixel each. */
const KEYS = [
  ...[4.5, 6.5, 8.5, 10.5].map((x) => ring(x, 5.5, 0.6)),
  ...[5.5, 7.5, 9.5].map((x) => ring(x, 7.5, 0.6)),
];
const LOCK = box(2.5, 6.5, 12.5, 13.5, 2.5);
const EYE = path(
  'M1.3 7.5 C2.6 4.8 4.8 3.2 7.5 3.2 C10.2 3.2 12.4 4.8 13.7 7.5 C12.4 10.2 10.2 11.8 7.5 11.8 C4.8 11.8 2.6 10.2 1.3 7.5 Z',
);
const PAGE = box(2.5, 2.5, 12.5, 12.5, 2.5);
const OPEN_PAGE = line('7.5 2.5, 2.5 2.5, 2.5 12.5, 12.5 12.5, 12.5 7.5', 2.5);
const PEN = shape('11.6 1.5 1, 13.5 3.4 1, 7.7 9.2 0.5, 5.4 9.6 0.3, 5.8 7.3 0.5');
const LEAF = box(1.5, 2.5, 13.5, 13.5, 2.5);
const WARNING = shape('7.5 1.6 1.4, 14 13.5 1.4, 1 13.5 1.4');
const BINDING = [line('1.5 6.5, 13.5 6.5'), line('4.5 1.5, 4.5 3.5'), line('10.5 1.5, 10.5 3.5')];
const FLASK = path(
  'M5.5 1.5 L5.5 5 L2 11.4 C1.4 12.5 2.1 13.5 3.3 13.5 L11.7 13.5 C12.9 13.5 13.6 12.5 13 11.4 L9.5 5 L9.5 1.5',
);

const knob = (x: number, y: number): Shape => ring(x, y, 2);

export const THINGS = {
  settings: {
    line: [COG, HUB],
    tone: [COG],
    solid: { body: [COG], cut: [HUB] },
  },
  sliders: {
    kind: 'sign',
    line: [
      line('1.5 4.5, 7.5 4.5'),
      knob(9.5, 4.5),
      line('11.5 4.5, 13.5 4.5'),
      line('1.5 10.5, 3.5 10.5'),
      knob(5.5, 10.5),
      line('7.5 10.5, 13.5 10.5'),
    ],
    tone: [knob(9.5, 4.5), knob(5.5, 10.5)],
    solid: {
      body: [knob(9.5, 4.5), knob(5.5, 10.5)],
      line: [line('1.5 4.5, 13.5 4.5'), line('1.5 10.5, 13.5 10.5')],
    },
  },
  'settings-2': {
    kind: 'sign',
    line: [
      line('1.5 4.5, 3.5 4.5'),
      knob(5.5, 4.5),
      line('7.5 4.5, 13.5 4.5'),
      line('1.5 10.5, 7.5 10.5'),
      knob(9.5, 10.5),
      line('11.5 10.5, 13.5 10.5'),
    ],
    tone: [knob(5.5, 4.5), knob(9.5, 10.5)],
    solid: {
      body: [knob(5.5, 4.5), knob(9.5, 10.5)],
      line: [line('1.5 4.5, 13.5 4.5'), line('1.5 10.5, 13.5 10.5')],
    },
  },
  environment: {
    kind: 'sign',
    line: [ring(3.5, 11.5, 2), line('8.5 3.5, 13.5 3.5'), line('8.5 11.5, 13.5 11.5')],
    tone: [ring(3.5, 11.5, 2)],
    ink: [ring(3.5, 3.5, 2.5)],
    solid: {
      body: [ring(3.5, 3.5, 2), ring(3.5, 11.5, 2)],
      line: [line('8.5 3.5, 13.5 3.5'), line('8.5 11.5, 13.5 11.5')],
    },
  },
  'square-pen': {
    line: [OPEN_PAGE, PEN],
    tone: [PAGE],
    solid: { body: [PEN], line: [OPEN_PAGE] },
  },
  pencil: {
    kind: 'sign',
    line: [PENCIL, line('8.9 3.5, 11.5 6.1')],
    tone: [PENCIL],
    solid: { body: [PENCIL], cut: [slit('9.3 3.9, 11.1 5.7', 1)] },
  },
  pin: {
    kind: 'sign',
    line: [PIN, line('7.5 8.5, 7.5 13.5')],
    tone: [PIN],
    solid: { body: [PIN], line: [line('7.5 8.5, 7.5 13.5')] },
  },
  'pin-off': {
    kind: 'sign',
    line: [
      line('7 1.5, 9.5 1.5 1, 9.5 5.5 1, 11 7.8'),
      line('8.5 8.5, 3.5 8.5 1, 5.5 5.5'),
      line('7.5 8.5, 7.5 13.5'),
      line('1.5 1.5, 13.5 13.5'),
    ],
  },
  zap: { kind: 'sign', line: [BOLT], tone: [BOLT], solid: { body: [BOLT] } },
  sparkles: {
    kind: 'sign',
    line: [SPARK, line('12.5 1.5, 12.5 3.5'), line('11.5 2.5, 13.5 2.5')],
    tone: [SPARK],
    solid: { body: [SPARK], line: [line('12.5 1.5, 12.5 3.5'), line('11.5 2.5, 13.5 2.5')] },
  },
  brain: {
    line: [
      LOBE,
      OTHER_LOBE,
      line('3.9 4, 5.5 5.6'),
      line('11.1 4, 9.5 5.6'),
      line('2.9 9.7, 4.9 8.8'),
      line('12.1 9.7, 10.1 8.8'),
    ],
    tone: [LOBE, OTHER_LOBE],
  },
  lock: {
    line: [LOCK, line('4.5 6.5, 4.5 1.5, 10.5 1.5, 10.5 6.5', 3), line('7.5 9.5, 7.5 10.5')],
    tone: [LOCK],
  },
  'lock-open': {
    line: [LOCK, line('4.5 6.5, 4.5 1.5, 10.5 1.5, 10.5 3.5', 3), line('7.5 9.5, 7.5 10.5')],
    tone: [LOCK],
  },
  eye: { line: [EYE, HUB], tone: [EYE], solid: { body: [EYE], cut: [HUB] } },
  'eye-off': {
    line: [
      path(
        'M5.4 3.6 C6.1 3.3 6.8 3.2 7.5 3.2 C10.2 3.2 12.4 4.8 13.7 7.5 C13.3 8.4 12.7 9.2 12 9.8',
      ),
      path(
        'M3.6 4.7 C2.6 5.4 1.8 6.4 1.3 7.5 C2.6 10.2 4.8 11.8 7.5 11.8 C8.4 11.8 9.3 11.6 10.1 11.2',
      ),
      line('1.5 1.5, 13.5 13.5'),
      roomy(path('M5.9 6.3 C5.2 7.6 6 9.4 7.5 9.5 C8 9.5 8.4 9.4 8.8 9.1')),
    ],
  },
  gauge: {
    line: [arc(7.5, 8.5, 6, 235, 485), line('7.5 8.5, 10.5 5.5')],
    ink: [ring(7.5, 8.5, 1.3)],
  },
  hourglass: {
    kind: 'sign',
    line: [
      line('2.5 1.5, 12.5 1.5'),
      line('2.5 13.5, 12.5 13.5'),
      path('M3.5 1.5 L3.5 3 C3.5 5.6 6.4 5.9 6.4 7.5 C6.4 9.1 3.5 9.4 3.5 12 L3.5 13.5'),
      path('M11.5 1.5 L11.5 3 C11.5 5.6 8.6 5.9 8.6 7.5 C8.6 9.1 11.5 9.4 11.5 12 L11.5 13.5'),
    ],
    tone: [
      path(
        'M3.5 13.5 L3.5 12 C3.5 9.4 6.4 9.1 6.4 7.5 L8.6 7.5 C8.6 9.1 11.5 9.4 11.5 12 L11.5 13.5 Z',
      ),
    ],
  },
  'alarm-clock': {
    line: [
      ring(7.5, 8.5, 5),
      by(line('7.5 5.5, 7.5 8.5, 9.5 10.5'), line('7.5 6, 7.5 8.5, 9 10')),
      line('1.5 4.5, 4 2'),
      line('13.5 4.5, 11 2'),
    ],
    tone: [ring(7.5, 8.5, 5)],
  },
  timer: {
    line: [ring(7.5, 8.5, 5), line('7.5 8.5, 9.5 6.5'), line('5.5 1.5, 9.5 1.5')],
    tone: [ring(7.5, 8.5, 5)],
  },
  calendar: { line: [LEAF, ...BINDING], tone: [LEAF] },
  'calendar-clock': {
    line: [
      line('6 13.5, 1.5 13.5, 1.5 2.5, 13.5 2.5, 13.5 6', 2.5),
      line('1.5 6.5, 6.5 6.5'),
      line('4.5 1.5, 4.5 3.5'),
      line('10.5 1.5, 10.5 3.5'),
      ring(10.5, 10.5, 3),
      by(line('10.5 9.5, 10.5 10.5, 11.5 10.5'), line('9.5 8.5, 9.5 9.5')),
    ],
    tone: [ring(10.5, 10.5, 3)],
  },
  flask: {
    kind: 'sign',
    line: [line('4.5 1.5, 10.5 1.5'), FLASK, line('3.4 9.5, 11.6 9.5')],
    tone: [
      path(
        'M3.1 9.5 L11.9 9.5 L13 11.4 C13.6 12.5 12.9 13.5 11.7 13.5 L3.3 13.5 C2.1 13.5 1.4 12.5 2 11.4 Z',
      ),
    ],
  },
  eraser: {
    line: [
      shape('8.6 2.1 1, 12.9 6.4 1, 6.8 12.5 1, 5.2 12.5 1, 1.9 9.2 1, 1.9 8.8 1'),
      line('5.1 5.6, 9.4 9.9'),
      line('5.5 12.5, 13.5 12.5'),
    ],
    tone: [shape('8.6 2.1 1, 12.9 6.4 1, 9.4 9.9 0, 5.1 5.6 0')],
  },
  wrench: { line: [WRENCH], tone: [WRENCH], solid: { body: [WRENCH] } },
  palette: {
    line: [PALETTE],
    tone: [PALETTE],
    ink: [ring(4.5, 7.5, 1), ring(5.5, 4.5, 1), ring(9.5, 4.5, 1)],
    solid: { body: [PALETTE], cut: [ring(4.5, 7.5, 1), ring(5.5, 4.5, 1), ring(9.5, 4.5, 1)] },
  },
  paperclip: {
    line: [
      path(
        'M12.6 7 L7.6 12 C6.1 13.5 3.9 13.5 2.6 12.2 C1.3 10.9 1.3 8.7 2.8 7.2 L7.6 2.4 C8.6 1.4 10.1 1.4 11 2.3 C11.9 3.2 11.9 4.7 10.9 5.7 L6.4 10.2 C5.9 10.7 5.2 10.7 4.8 10.3 C4.4 9.9 4.4 9.2 4.9 8.7 L9 4.6',
      ),
    ],
  },
  plug: {
    kind: 'sign',
    line: [
      line('5.5 1.5, 5.5 4.5'),
      line('9.5 1.5, 9.5 4.5'),
      shape('3.5 4.5 1, 11.5 4.5 1, 11.5 10.5 3.5, 3.5 10.5 3.5'),
      line('7.5 10.5, 7.5 13.5'),
    ],
    tone: [shape('3.5 4.5 1, 11.5 4.5 1, 11.5 10.5 3.5, 3.5 10.5 3.5')],
    solid: {
      body: [shape('3.5 4.5 1, 11.5 4.5 1, 11.5 10.5 3.5, 3.5 10.5 3.5')],
      line: [line('5.5 1.5, 5.5 4.5'), line('9.5 1.5, 9.5 4.5'), line('7.5 10.5, 7.5 13.5')],
    },
  },
  camera: {
    line: [
      shape(
        '1.5 4.5 2, 4.2 4.5 1, 5.5 2.5 1, 9.5 2.5 1, 10.8 4.5 1, 13.5 4.5 2, 13.5 12.5 2.5, 1.5 12.5 2.5',
      ),
      ring(7.5, 8.5, 2),
    ],
    tone: [
      shape(
        '1.5 4.5 2, 4.2 4.5 1, 5.5 2.5 1, 9.5 2.5 1, 10.8 4.5 1, 13.5 4.5 2, 13.5 12.5 2.5, 1.5 12.5 2.5',
      ),
    ],
    solid: {
      body: [
        shape(
          '1.5 4.5 2, 4.2 4.5 1, 5.5 2.5 1, 9.5 2.5 1, 10.8 4.5 1, 13.5 4.5 2, 13.5 12.5 2.5, 1.5 12.5 2.5',
        ),
      ],
      cut: [ring(7.5, 8.5, 2)],
    },
  },
  monitor: {
    line: [SCREEN, line('7.5 10.5, 7.5 13.5'), line('4.5 13.5, 10.5 13.5')],
    tone: [SCREEN],
    solid: { body: [SCREEN], line: [line('7.5 10.5, 7.5 13.5'), line('4.5 13.5, 10.5 13.5')] },
  },
  laptop: { line: [LID, line('1.5 12.5, 13.5 12.5')], tone: [LID] },
  smartphone: {
    line: [PHONE, line('6.5 11.5, 8.5 11.5')],
    tone: [PHONE],
    solid: { body: [PHONE], cut: [slit('6.5 11.5, 8.5 11.5', 1.1)] },
  },
  tablet: { line: [TABLET, line('6.5 11.5, 8.5 11.5')], tone: [TABLET] },
  keyboard: {
    line: [PAD, line('5.5 9.5, 9.5 9.5')],
    tone: [PAD],
    ink: KEYS,
    solid: { body: [PAD], cut: [...KEYS, slit('5.5 9.5, 9.5 9.5', 1.1)] },
  },
  command: {
    kind: 'sign',
    line: [
      path(
        'M5.5 5.5 L5.5 4 C5.5 1.2 1.5 1.2 1.5 3.5 C1.5 5.8 3 5.5 4 5.5 L11 5.5 C12 5.5 13.5 5.8 13.5 3.5 C13.5 1.2 9.5 1.2 9.5 4 L9.5 11 C9.5 13.8 13.5 13.8 13.5 11.5 C13.5 9.2 12 9.5 11 9.5 L4 9.5 C3 9.5 1.5 9.2 1.5 11.5 C1.5 13.8 5.5 13.8 5.5 11 Z',
      ),
    ],
  },
  sun: {
    kind: 'sign',
    line: [ring(7.5, 7.5, 3), ...RAYS],
    tone: [ring(7.5, 7.5, 3)],
    solid: { body: [ring(7.5, 7.5, 3)], line: RAYS },
  },
  moon: { line: [CRESCENT], tone: [CRESCENT], solid: { body: [CRESCENT] } },

  bug: {
    line: [
      SHELL,
      line('5.5 5.5, 5.5 2.5, 9.5 2.5, 9.5 5.5', 2),
      line('1.5 9.5, 4.5 9.5'),
      line('10.5 9.5, 13.5 9.5'),
      line('2.5 4.5, 4.8 6.6'),
      line('12.5 4.5, 10.2 6.6'),
    ],
    tone: [SHELL],
  },
  bookmark: {
    kind: 'sign',
    line: [shape('3.5 1.5 2, 11.5 1.5 2, 11.5 13.4 0.8, 7.5 10.5 0.6, 3.5 13.4 0.8')],
    tone: [shape('3.5 1.5 2, 11.5 1.5 2, 11.5 13.4 0.8, 7.5 10.5 0.6, 3.5 13.4 0.8')],
    solid: { body: [shape('3.5 1.5 2, 11.5 1.5 2, 11.5 13.4 0.8, 7.5 10.5 0.6, 3.5 13.4 0.8')] },
  },
  replace: {
    kind: 'sign',
    line: [
      box(1.5, 1.5, 6.5, 6.5, 1.5),
      box(8.5, 8.5, 13.5, 13.5, 1.5),
      line('9.5 3.5, 11.5 3.5, 11.5 6', 1.5),
      line('5.5 11.5, 3.5 11.5, 3.5 9', 1.5),
    ],
    tone: [box(8.5, 8.5, 13.5, 13.5, 1.5)],
  },
  'text-cursor': {
    kind: 'sign',
    line: [
      line('5.5 1.5, 7.5 3 1, 9.5 1.5'),
      line('7.5 3, 7.5 12'),
      line('5.5 13.5, 7.5 12 1, 9.5 13.5'),
    ],
  },
  list: {
    kind: 'sign',
    line: [3.5, 7.5, 11.5].map((y) => line(`5.5 ${y}, 13.5 ${y}`)),
    ink: [3.5, 7.5, 11.5].map((y) => ring(2.5, y, 1.3)),
  },
  'list-checks': {
    kind: 'sign',
    line: [
      by(line('1.5 3.5, 3 5, 5.5 2.5'), line('2.5 4.5, 3.5 5.5, 5.5 3.5')),
      by(line('1.5 10.5, 3 12, 5.5 9.5'), line('2.5 9.5, 3.5 10.5, 5.5 8.5')),
      by(line('8.5 4.5, 13.5 4.5'), line('7.5 4.5, 12.5 4.5')),
      by(line('8.5 11.5, 13.5 11.5'), line('7.5 9.5, 12.5 9.5')),
    ],
  },
  'list-todo': {
    kind: 'sign',
    line: [
      box(1.5, 2.5, 5.5, 6.5, 1.2),
      line('1.5 11.5, 3 13, 5.5 10.5'),
      line('8.5 4.5, 13.5 4.5'),
      line('8.5 11.5, 13.5 11.5'),
    ],
    tone: [box(1.5, 2.5, 5.5, 6.5, 1.2)],
  },
  'list-filter': {
    kind: 'sign',
    line: [line('1.5 3.5, 13.5 3.5'), line('3.5 7.5, 11.5 7.5'), line('5.5 11.5, 9.5 11.5')],
  },
  'list-tree': {
    kind: 'sign',
    line: [
      line('1.5 2.5, 13.5 2.5'),
      line('3.5 2.5, 3.5 11.5, 6.5 11.5', 2),
      line('3.5 7.5, 6.5 7.5'),
      line('8.5 7.5, 13.5 7.5'),
      line('8.5 11.5, 13.5 11.5'),
    ],
  },
  'triangle-alert': {
    line: [WARNING],
    ink: [
      WARNING,
      by(box(6.75, 5.2, 8.25, 9.1, 0.5), box(6.8, 5.6, 8.2, 8.8, 0.5)),
      by(ring(7.5, 11, 0.9), ring(7.5, 10.4, 0.8)),
    ],
  },
} satisfies Record<string, Glyph>;
