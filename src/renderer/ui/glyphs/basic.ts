/** Signs and arrows: what a control does, with no thing in it. */
import { arc, box, by, type Glyph, line, path, ring, shape, slit } from './draw';

const CENTRE = 7.5;
/** The same points turned by quarters around the centre. */
const turned = (points: string, quarters: number): string =>
  points
    .split(',')
    .map((one) => {
      const [x = 0, y = 0] = one.trim().split(' ').map(Number);
      let [dx, dy] = [x - CENTRE, y - CENTRE];
      for (let step = 0; step < quarters; step += 1) [dx, dy] = [-dy, dx];
      return `${CENTRE + dx} ${CENTRE + dy}`;
    })
    .join(', ');

const STEM = '7.5 12.5, 7.5 2.5';
const HEAD = '3.5 6.5, 7.5 2.5, 11.5 6.5';
const arrow = (quarters: number): Glyph => ({
  kind: 'sign',
  line: [line(turned(STEM, quarters)), line(turned(HEAD, quarters))],
});

/** The arrow two pixels thick, for a filled disc. */
const BOLD_UP = shape('8 2.2, 12.6 6.8, 11.2 8.2, 9 6, 9 13, 7 13, 7 6, 4.8 8.2, 3.4 6.8', 0.4);

const TRAY = line('1.5 9.5, 1.5 12.5, 13.5 12.5, 13.5 9.5', 2.5);

const LOOP_CW = [
  arc(7.5, 7.5, 5, 90, 405),
  line('11.04 3.96, 12.5 5.5'),
  line('12.5 2.5, 12.5 5.5, 9.5 5.5'),
];
const LOOP_CCW = [
  arc(7.5, 7.5, 5, 270, -45),
  line('3.96 3.96, 2.5 5.5'),
  line('2.5 2.5, 2.5 5.5, 5.5 5.5'),
];

const PLANE = shape('13.6 1.4 0.6, 9 13.6 0.8, 6.5 8.5 0.5, 1.4 6 0.8');

const LENS = ring(6.5, 6.5, 5);
const HANDLE = by(line('10.1 10.1, 13.5 13.5'), line('9.4 9.4, 12.5 12.5'));

export const BASIC = {
  'arrow-up': {
    ...arrow(0),
    // On the send button's disc: two pixels thick, on the middle of the slot itself.
    solid: { body: [], cut: [BOLD_UP] },
  },
  'arrow-right': arrow(1),
  'arrow-down': arrow(2),
  'arrow-left': arrow(3),
  'arrow-up-right': {
    kind: 'sign',
    line: [line('3.5 11.5, 11.5 3.5'), line('5.5 3.5, 11.5 3.5, 11.5 9.5')],
  },
  'arrow-down-to-line': {
    kind: 'sign',
    line: [
      line('7.5 1.5, 7.5 9.5'),
      line('3.5 5.5, 7.5 9.5, 11.5 5.5'),
      line('2.5 12.5, 12.5 12.5'),
    ],
  },
  'arrow-left-right': {
    kind: 'sign',
    line: [
      line('1.5 4.5, 13.5 4.5'),
      line('10.5 1.5, 13.5 4.5, 10.5 7.5'),
      line('13.5 10.5, 1.5 10.5'),
      line('4.5 7.5, 1.5 10.5, 4.5 13.5'),
    ],
  },
  'arrow-up-down': {
    kind: 'sign',
    line: [
      line('4.5 13.5, 4.5 1.5'),
      line('1.5 4.5, 4.5 1.5, 7.5 4.5'),
      line('10.5 1.5, 10.5 13.5'),
      line('7.5 10.5, 10.5 13.5, 13.5 10.5'),
    ],
  },
  download: {
    kind: 'sign',
    line: [line('7.5 1.5, 7.5 8.5'), line('4.5 5.5, 7.5 8.5, 10.5 5.5'), TRAY],
  },
  upload: {
    kind: 'sign',
    line: [line('7.5 8.5, 7.5 1.5'), line('4.5 4.5, 7.5 1.5, 10.5 4.5'), TRAY],
  },
  'external-link': {
    line: [
      line('6.5 2.5, 2.5 2.5, 2.5 12.5, 12.5 12.5, 12.5 8.5', 2.5),
      line('7.5 7.5, 13.5 1.5'),
      line('9.5 1.5, 13.5 1.5, 13.5 5.5'),
    ],
    tone: [box(2.5, 2.5, 12.5, 12.5, 2.5)],
  },
  'corner-down-left': {
    kind: 'sign',
    line: [line('12.5 2.5, 12.5 9.5, 2.5 9.5', 2.5), line('5.5 6.5, 2.5 9.5, 5.5 12.5')],
  },
  'corner-up-left': {
    kind: 'sign',
    line: [line('12.5 12.5, 12.5 5.5, 2.5 5.5', 2.5), line('5.5 2.5, 2.5 5.5, 5.5 8.5')],
  },
  reply: {
    kind: 'sign',
    line: [line('1.5 6.5, 13.5 6.5, 13.5 12.5', 4.5), line('5.5 2.5, 1.5 6.5, 5.5 10.5')],
  },
  forward: {
    kind: 'sign',
    line: [line('13.5 6.5, 1.5 6.5, 1.5 12.5', 4.5), line('9.5 2.5, 13.5 6.5, 9.5 10.5')],
  },
  undo: {
    line: [line('2.5 5.5, 12.5 5.5, 12.5 12.5, 6.5 12.5', 3.5), line('5.5 2.5, 2.5 5.5, 5.5 8.5')],
  },
  redo: {
    line: [line('12.5 5.5, 2.5 5.5, 2.5 12.5, 8.5 12.5', 3.5), line('9.5 2.5, 12.5 5.5, 9.5 8.5')],
  },
  refresh: {
    line: [
      arc(7.5, 7.5, 5, 275, 405),
      line('11.04 3.96, 12.5 5.5'),
      line('12.5 2.5, 12.5 5.5, 9.5 5.5'),
      arc(7.5, 7.5, 5, 95, 225),
      line('3.96 11.04, 2.5 9.5'),
      line('2.5 12.5, 2.5 9.5, 5.5 9.5'),
    ],
  },
  'rotate-cw': { line: LOOP_CW },
  'rotate-ccw': { line: LOOP_CCW },
  history: {
    line: [...LOOP_CCW, by(line('7.5 4.5, 7.5 7.5, 9.5 9.5'), line('7.5 5.5, 7.5 7.5, 9 9'))],
  },
  'chevron-down': {
    kind: 'sign',
    line: [by(line('3.5 5.5, 7.5 9.5, 11.5 5.5'), line('4.5 6.5, 7.5 9.5, 10.5 6.5'))],
  },
  'chevron-up': {
    kind: 'sign',
    line: [by(line('3.5 9.5, 7.5 5.5, 11.5 9.5'), line('4.5 9.5, 7.5 6.5, 10.5 9.5'))],
  },
  'chevron-right': {
    kind: 'sign',
    line: [by(line('5.5 3.5, 9.5 7.5, 5.5 11.5'), line('6.5 4.5, 9.5 7.5, 6.5 10.5'))],
  },
  'chevron-left': {
    kind: 'sign',
    line: [by(line('9.5 3.5, 5.5 7.5, 9.5 11.5'), line('8.5 4.5, 5.5 7.5, 8.5 10.5'))],
  },
  'chevrons-up-down': {
    kind: 'sign',
    line: [
      by(line('4.5 5.5, 7.5 2.5, 10.5 5.5'), line('5.5 5.5, 7.5 3.5, 9.5 5.5')),
      by(line('4.5 9.5, 7.5 12.5, 10.5 9.5'), line('5.5 9.5, 7.5 11.5, 9.5 9.5')),
    ],
  },
  maximize: {
    line: [
      line('8.5 2.5, 12.5 2.5, 12.5 6.5'),
      line('12.5 2.5, 8.5 6.5'),
      line('6.5 12.5, 2.5 12.5, 2.5 8.5'),
      line('2.5 12.5, 6.5 8.5'),
    ],
  },
  minimize: {
    line: [
      line('8.5 2.5, 8.5 6.5, 12.5 6.5'),
      line('8.5 6.5, 13.5 1.5'),
      line('6.5 12.5, 6.5 8.5, 2.5 8.5'),
      line('6.5 8.5, 1.5 13.5'),
    ],
  },
  move: {
    kind: 'sign',
    line: [
      line('7.5 1.5, 7.5 13.5'),
      line('1.5 7.5, 13.5 7.5'),
      ...[0, 1, 2, 3].map((quarters) => line(turned('5.5 3.5, 7.5 1.5, 9.5 3.5', quarters))),
    ],
  },
  'log-in': {
    line: [
      line('7.5 2.5, 12.5 2.5, 12.5 12.5, 7.5 12.5', 2.5),
      line('1.5 7.5, 8.5 7.5'),
      line('5.5 4.5, 8.5 7.5, 5.5 10.5'),
    ],
  },
  'log-out': {
    line: [
      line('7.5 2.5, 2.5 2.5, 2.5 12.5, 7.5 12.5', 2.5),
      line('6.5 7.5, 13.5 7.5'),
      line('10.5 4.5, 13.5 7.5, 10.5 10.5'),
    ],
  },
  check: {
    kind: 'sign',
    line: [by(line('2.5 7.5, 5.5 10.5, 12.5 3.5'), line('3.5 8.5, 5.5 10.5, 11.5 4.5'))],
  },
  x: { kind: 'sign', line: [line('3.5 3.5, 11.5 11.5'), line('11.5 3.5, 3.5 11.5')] },
  plus: { kind: 'sign', line: [line('7.5 2.5, 7.5 12.5'), line('2.5 7.5, 12.5 7.5')] },
  minus: { kind: 'sign', line: [line('2.5 7.5, 12.5 7.5')] },
  diff: {
    kind: 'sign',
    line: [line('7.5 1.5, 7.5 9.5'), line('3.5 5.5, 11.5 5.5'), line('3.5 12.5, 11.5 12.5')],
  },
  ellipsis: { kind: 'sign', ink: [ring(2.5, 7.5, 1.3), ring(7.5, 7.5, 1.3), ring(12.5, 7.5, 1.3)] },
  'ellipsis-vertical': {
    kind: 'sign',
    ink: [ring(7.5, 2.5, 1.3), ring(7.5, 7.5, 1.3), ring(7.5, 12.5, 1.3)],
  },
  dot: { kind: 'sign', ink: [ring(7.5, 7.5, 2.5)] },
  grip: {
    kind: 'sign',
    ink: [5.5, 9.5].flatMap((x) => [3.5, 7.5, 11.5].map((y) => ring(x, y, 1.3))),
  },
  search: {
    kind: 'sign',
    line: [LENS, HANDLE],
    tone: [LENS],
    solid: { body: [LENS], line: [HANDLE] },
  },
  'zoom-in': {
    kind: 'sign',
    line: [LENS, HANDLE, line('6.5 4.5, 6.5 8.5'), line('4.5 6.5, 8.5 6.5')],
    tone: [LENS],
  },
  'zoom-out': { kind: 'sign', line: [LENS, HANDLE, line('4.5 6.5, 8.5 6.5')], tone: [LENS] },
  play: {
    kind: 'sign',
    line: [shape('3.5 1.6, 13.2 7.5, 3.5 13.4', 1.6)],
    tone: [shape('3.5 1.6, 13.2 7.5, 3.5 13.4', 1.6)],
  },
  pause: {
    kind: 'sign',
    ink: [
      by(box(4, 3, 6, 12, 0.6), box(5, 4, 7, 11, 0.5)),
      by(box(9, 3, 11, 12, 0.6), box(8, 4, 10, 11, 0.5)),
    ],
  },
  square: {
    kind: 'sign',
    line: [box(3.5, 3.5, 11.5, 11.5, 2)],
    tone: [box(3.5, 3.5, 11.5, 11.5, 2)],
  },
  power: {
    line: [line('7.5 1.5, 7.5 7.5'), arc(7.5, 7.5, 6, 42, 318)],
  },
  send: {
    line: [PLANE, line('6.5 8.5, 13.5 1.5')],
    tone: [PLANE],
    solid: { body: [PLANE], cut: [slit('6.9 8.1, 10.6 4.4', 1)] },
  },
  link: {
    line: [
      path(
        'M6 9 C7.2 10.3 9.2 10.3 10.4 9.1 L12.4 7.1 C13.7 5.8 13.7 3.8 12.4 2.6 C11.2 1.3 9.2 1.3 7.9 2.6 L6.9 3.6',
      ),
      path(
        'M9 6 C7.8 4.7 5.8 4.7 4.6 5.9 L2.6 7.9 C1.3 9.2 1.3 11.2 2.6 12.4 C3.8 13.7 5.8 13.7 7.1 12.4 L8.1 11.4',
      ),
    ],
  },
  'at-sign': {
    line: [
      ring(7.5, 7.5, 3),
      path('M10.5 4.5 L10.5 8.5 C10.5 10.8 13.5 10.8 13.5 7.5'),
      arc(7.5, 7.5, 6, 90, -217),
    ],
  },
  hash: {
    kind: 'sign',
    line: [
      line('6 1.5, 4.5 13.5'),
      line('10.5 1.5, 9 13.5'),
      line('2.5 5.5, 12.5 5.5'),
      line('2.5 9.5, 12.5 9.5'),
    ],
  },
  type: {
    kind: 'sign',
    line: [
      line('2.5 4.5, 2.5 2.5, 12.5 2.5, 12.5 4.5', 0.5),
      line('7.5 2.5, 7.5 12.5'),
      line('5.5 12.5, 9.5 12.5'),
    ],
  },
  infinity: {
    kind: 'sign',
    line: [
      path(
        'M7.5 7.5 C6.2 5.6 5.4 4.5 4.2 4.5 C2.6 4.5 1.5 5.8 1.5 7.5 C1.5 9.2 2.6 10.5 4.2 10.5 C5.4 10.5 6.2 9.4 7.5 7.5 C8.8 5.6 9.6 4.5 10.8 4.5 C12.4 4.5 13.5 5.8 13.5 7.5 C13.5 9.2 12.4 10.5 10.8 10.5 C9.6 10.5 8.8 9.4 7.5 7.5 Z',
      ),
    ],
  },
  code: {
    kind: 'sign',
    line: [
      line('4.5 3.5, 0.5 7.5, 4.5 11.5'),
      line('10.5 3.5, 14.5 7.5, 10.5 11.5'),
      line('8.7 2.5, 6.3 12.5'),
    ],
  },
  braces: {
    kind: 'sign',
    line: [
      path(
        'M6 2.5 C4.6 2.5 4.5 3.4 4.5 4.5 L4.5 5.5 C4.5 6.8 3.8 7.5 2.5 7.5 C3.8 7.5 4.5 8.2 4.5 9.5 L4.5 10.5 C4.5 11.6 4.6 12.5 6 12.5',
      ),
      path(
        'M9 2.5 C10.4 2.5 10.5 3.4 10.5 4.5 L10.5 5.5 C10.5 6.8 11.2 7.5 12.5 7.5 C11.2 7.5 10.5 8.2 10.5 9.5 L10.5 10.5 C10.5 11.6 10.4 12.5 9 12.5',
      ),
    ],
  },
  'wrap-text': {
    kind: 'sign',
    line: [
      line('1.5 3.5, 13.5 3.5'),
      line('1.5 7.5, 13.5 7.5, 13.5 11.5, 7.5 11.5', 2),
      line('9.5 9.5, 7.5 11.5, 9.5 13.5'),
      line('1.5 11.5, 4.5 11.5'),
    ],
  },
} satisfies Record<string, Glyph>;
