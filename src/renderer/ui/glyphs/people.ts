/** Talk and the ones who talk: messages, mail, people, agents, and what an ask looks like. */
import { box, by, type Glyph, line, path, ring, type Shape, shape, slit } from './draw';
import { DISC } from './status';

const BUBBLE = by(
  shape('1.5 2.5, 13.5 2.5, 13.5 10.5, 7.2 10.5 0.4, 4.5 13.2 0.7, 4.5 10.5 0, 1.5 10.5', 2.5),
  shape('2.5 3.5, 12.5 3.5, 12.5 9.5, 7.2 9.5 0.3, 4.9 11.8 0.6, 4.9 9.5 0, 2.5 9.5', 2),
);
const bubble = (...inside: readonly Shape[]): Glyph => ({
  line: [BUBBLE, ...inside],
  tone: [BUBBLE],
});

/** Two bubbles, the second behind the first and turned the other way. */
const FIRST = shape('1.5 1.5, 9.5 1.5, 9.5 7.5, 5.4 7.5 0.4, 3.5 9.4 0.6, 3.5 7.5 0, 1.5 7.5', 2);
const SECOND = line(
  '11.5 5.5, 13.5 5.5, 13.5 11.5, 11.5 11.5 0, 11.5 13.4 0.6, 9.6 11.5 0.4, 6.5 11.5',
  2,
);

const ENVELOPE = box(1.5, 2.5, 13.5, 12.5, 2.5);

const HEAD = ring(7.5, 4.5, 3);
const SHOULDERS = path('M2.5 13.5 C2.5 10.8 4.6 9.5 7.5 9.5 C10.4 9.5 12.5 10.8 12.5 13.5 Z');

const NEAR = path('M1.5 13.5 C1.5 10.8 3 9.5 5.5 9.5 C8 9.5 9.5 10.8 9.5 13.5 Z');

const BELL = path(
  'M3.5 6 C3.5 3.4 5.2 1.5 7.5 1.5 C9.8 1.5 11.5 3.4 11.5 6 C11.5 8.3 12.1 9.1 12.8 9.9 C13.4 10.6 13.1 11.5 12.2 11.5 L2.8 11.5 C1.9 11.5 1.6 10.6 2.2 9.9 C2.9 9.1 3.5 8.3 3.5 6 Z',
);

const CAPSULE = by(box(5.5, 1.5, 9.5, 8.5, 2), box(6.5, 2.5, 8.5, 8.5, 1));
const CRADLE = [line('3.5 6.5, 3.5 11.5, 11.5 11.5, 11.5 6.5', 4), line('7.5 11.5, 7.5 13.5')];

const MERIDIANS = path('M7.5 1.5 C3.5 5 3.5 10 7.5 13.5 C11.5 10 11.5 5 7.5 1.5 Z');
/** The meridians as cuts, above and below the equator's own. */
const EAST = path(
  'M7.5 2 C10.3 4 10.9 5.6 11 7 L10 7 C9.9 5.7 9.3 4.4 7.5 2.9 C5.7 4.4 5.1 5.7 5 7 L4 7 C4.1 5.6 4.7 4 7.5 2 Z',
);
const WEST = path(
  'M7.5 13 C10.3 11 10.9 9.4 11 8 L10 8 C9.9 9.3 9.3 10.6 7.5 12.1 C5.7 10.6 5.1 9.3 5 8 L4 8 C4.1 9.4 4.7 11 7.5 13 Z',
);

/** The shield of an ask for permission. */
const SHIELD = by(
  path(
    'M7.5 1.5 L12.5 3.4 L12.5 7 C12.5 10.2 10.6 12.4 7.5 13.6 C4.4 12.4 2.5 10.2 2.5 7 L2.5 3.4 Z',
  ),
  path('M7.5 2.4 L11.5 4 L11.5 7 C11.5 9.6 10 11.5 7.5 12.6 C5 11.5 3.5 9.6 3.5 7 L3.5 4 Z'),
);
const SHIELD_CHECK = by(line('5 7.4, 6.8 9.2, 10 5.6'), line('5.5 7.4, 6.9 8.8, 9.5 5.9'));
/** An ask that is open: the shield half filled, neither allowed nor refused. */
const HALF_SHIELD = by(
  path('M8 1.6 L8 13.4 L7.5 13.6 C4.4 12.4 2.5 10.2 2.5 7 L2.5 3.4 L7.5 1.5 Z'),
  path('M8 2.6 L8 12.4 L7.5 12.6 C5 11.5 3.5 9.6 3.5 7 L3.5 4 L7.5 2.4 Z'),
);

export const PEOPLE = {
  'message-square': { ...bubble(), solid: { body: [BUBBLE] } },
  'message-square-plus': bubble(
    by(line('7.5 4.5, 7.5 8.5'), line('7.5 5.5, 7.5 7.5')),
    by(line('5.5 6.5, 9.5 6.5'), line('6.5 6.5, 8.5 6.5')),
  ),
  'message-square-text': bubble(
    by(line('4.5 5.5, 10.5 5.5'), line('5.5 5.5, 9.5 5.5')),
    by(line('4.5 7.5, 8.5 7.5'), line('5.5 7.5, 8.5 7.5')),
  ),
  'message-circle': {
    line: [
      path(
        'M1.9 13.1 L2.7 10.8 C1.9 9.8 1.5 8.7 1.5 7.5 C1.5 4.2 4.2 1.5 7.5 1.5 C10.8 1.5 13.5 4.2 13.5 7.5 C13.5 10.8 10.8 13.5 7.5 13.5 C6.4 13.5 5.3 13.2 4.4 12.6 Z',
      ),
    ],
    tone: [
      path(
        'M1.9 13.1 L2.7 10.8 C1.9 9.8 1.5 8.7 1.5 7.5 C1.5 4.2 4.2 1.5 7.5 1.5 C10.8 1.5 13.5 4.2 13.5 7.5 C13.5 10.8 10.8 13.5 7.5 13.5 C6.4 13.5 5.3 13.2 4.4 12.6 Z',
      ),
    ],
  },
  'messages-square': {
    line: [FIRST, SECOND],
    tone: [FIRST],
    solid: { body: [FIRST], line: [SECOND] },
  },
  mail: {
    line: [ENVELOPE, line('2.2 4.2, 7.5 8.3 1, 12.8 4.2')],
    tone: [ENVELOPE],
    solid: { body: [ENVELOPE], cut: [slit('2.6 4.6, 7.5 8.4, 12.4 4.6', 1.1)] },
  },
  inbox: {
    line: [
      shape('3.6 2.5, 11.4 2.5, 13.5 8.5 0.6, 13.5 12.5, 1.5 12.5, 1.5 8.5 0.6', 2.2),
      line('1.7 8.5, 5 8.5, 6 10.5, 9 10.5, 10 8.5, 13.3 8.5', 0.8),
    ],
    tone: [shape('1.5 8.5 0, 5 8.5, 6 10.5, 9 10.5, 10 8.5, 13.5 8.5 0, 13.5 12.5, 1.5 12.5', 0.8)],
  },
  bell: {
    line: [BELL, line('6.5 13.5, 8.5 13.5')],
    tone: [BELL],
    solid: { body: [BELL], line: [line('6.5 13.5, 8.5 13.5')] },
  },
  'bell-off': {
    line: [
      path(
        'M5.2 2.2 C5.9 1.7 6.6 1.5 7.5 1.5 C9.8 1.5 11.5 3.4 11.5 6 C11.5 6.9 11.6 7.6 11.8 8.2',
      ),
      path(
        'M3.7 4.4 C3.6 4.9 3.5 5.4 3.5 6 C3.5 8.3 2.9 9.1 2.2 9.9 C1.6 10.6 1.9 11.5 2.8 11.5 L10.6 11.5',
      ),
      line('6.5 13.5, 8.5 13.5'),
      line('1.5 1.5, 13.5 13.5'),
    ],
  },
  mic: {
    line: [CAPSULE, ...CRADLE],
    tone: [CAPSULE],
    solid: { body: [CAPSULE], line: CRADLE },
  },
  'mic-off': {
    kind: 'tall',
    line: [
      line('5.5 3.5, 5.5 1.5, 9.5 1.5, 9.5 7.2', 2),
      line('3.5 6.5, 3.5 11.5, 9 11.5', 4),
      line('11.5 6.5, 11.5 8.5'),
      line('7.5 11.5, 7.5 13.5'),
      line('1.5 1.5, 13.5 13.5'),
    ],
  },
  user: {
    kind: 'sign',
    line: [HEAD, SHOULDERS],
    tone: [HEAD, SHOULDERS],
    solid: { body: [HEAD, SHOULDERS] },
  },
  users: {
    kind: 'sign',
    line: [
      ring(5.5, 4.5, 3),
      NEAR,
      path('M10.2 1.7 C11.6 2 12.5 3.1 12.5 4.5 C12.5 5.9 11.6 7 10.2 7.3'),
      path('M11.4 9.8 C12.9 10.4 13.5 11.7 13.5 13.5'),
    ],
    tone: [ring(5.5, 4.5, 3), NEAR],
  },
  'circle-user': {
    line: [
      DISC,
      ring(7.5, 5.5, 2),
      path('M3.7 12.1 C4.3 10.4 5.7 9.5 7.5 9.5 C9.3 9.5 10.7 10.4 11.3 12.1'),
    ],
    tone: [DISC],
    solid: {
      body: [DISC],
      cut: [
        ring(7.5, 5.5, 2),
        path('M3.7 12.1 C4.3 10.4 5.7 9.5 7.5 9.5 C9.3 9.5 10.7 10.4 11.3 12.1 Z'),
      ],
    },
  },
  bot: {
    line: [
      box(2.5, 4.5, 12.5, 12.5, 2.5),
      line('7.5 4.5, 7.5 2.5'),
      line('5.5 7.5, 5.5 9.5'),
      line('9.5 7.5, 9.5 9.5'),
    ],
    tone: [box(2.5, 4.5, 12.5, 12.5, 2.5)],
    ink: [ring(7.5, 1.9, 1.1)],
    solid: {
      body: [box(2.5, 4.5, 12.5, 12.5, 2.5)],
      cut: [slit('5.5 7.5, 5.5 9.5', 1), slit('9.5 7.5, 9.5 9.5', 1)],
      line: [line('7.5 4.5, 7.5 2.5')],
    },
  },
  'sub-agent': {
    kind: 'sign',
    line: [
      ring(3.5, 3.5, 2),
      line('3.5 5.5, 3.5 9.5, 5.5 9.5', 2),
      path(
        'M9.5 5.5 C9.8 8.3 10.7 9.2 13.5 9.5 C10.7 9.8 9.8 10.7 9.5 13.5 C9.2 10.7 8.3 9.8 5.5 9.5 C8.3 9.2 9.2 8.3 9.5 5.5 Z',
      ),
    ],
    tone: [ring(3.5, 3.5, 2)],
    ink: [
      path(
        'M9.5 5.5 C9.8 8.3 10.7 9.2 13.5 9.5 C10.7 9.8 9.8 10.7 9.5 13.5 C9.2 10.7 8.3 9.8 5.5 9.5 C8.3 9.2 9.2 8.3 9.5 5.5 Z',
      ),
    ],
  },
  hand: {
    kind: 'sign',
    line: [
      path(
        'M4.5 9 L4.5 3.6 C4.5 2.2 6.5 2.2 6.5 3.6 L6.5 2.6 C6.5 1.2 8.5 1.2 8.5 2.6 L8.5 3.6 C8.5 2.2 10.5 2.2 10.5 3.6 L10.5 5.1 C10.5 3.7 12.5 3.7 12.5 5.1 L12.5 9 C12.5 11.9 10.7 13.5 8.3 13.5 C6.3 13.5 5 12.8 3.9 11.4 L1.9 8.9 C1.1 7.8 2.6 6.6 3.5 7.6 L4.5 8.8',
      ),
      by(line('6.5 3.6, 6.5 6.5'), line('6.5 4.4, 6.5 6.5')),
      by(line('8.5 3.6, 8.5 6.5'), line('8.5 4.4, 8.5 6.5')),
      by(line('10.5 5.1, 10.5 7'), line('10.5 5.5, 10.5 7')),
    ],
    tone: [
      path(
        'M4.5 9 L4.5 3.6 C4.5 2.2 6.5 2.2 6.5 3.6 L6.5 2.6 C6.5 1.2 8.5 1.2 8.5 2.6 L8.5 3.6 C8.5 2.2 10.5 2.2 10.5 3.6 L10.5 5.1 C10.5 3.7 12.5 3.7 12.5 5.1 L12.5 9 C12.5 11.9 10.7 13.5 8.3 13.5 C6.3 13.5 5 12.8 3.9 11.4 L1.9 8.9 C1.1 7.8 2.6 6.6 3.5 7.6 L4.5 8.8 Z',
      ),
    ],
  },
  info: {
    line: [DISC, line('7.5 7.5, 7.5 10.5')],
    tone: [DISC],
    ink: [ring(7.5, 4.8, 0.85)],
    solid: { body: [DISC], cut: [slit('7.5 7.4, 7.5 10.6', 1.2), ring(7.5, 4.8, 0.85)] },
  },
  'circle-help': {
    line: [
      DISC,
      by(
        path('M5.6 5.9 C5.6 4.7 6.4 4 7.5 4 C8.6 4 9.4 4.7 9.4 5.7 C9.4 6.9 7.5 7.1 7.5 8.4'),
        path('M5.9 6.1 C5.9 5 6.6 4.5 7.5 4.5 C8.4 4.5 9.1 5 9.1 5.9 C9.1 6.9 7.5 7 7.5 8.2'),
      ),
    ],
    tone: [DISC],
    ink: [by(ring(7.5, 10.6, 0.85), ring(7.5, 10.2, 0.8))],
  },
  shield: { kind: 'tall', line: [SHIELD], tone: [SHIELD], solid: { body: [SHIELD] } },
  'shield-check': { kind: 'tall', line: [SHIELD, SHIELD_CHECK], tone: [SHIELD] },
  'shield-alert': {
    kind: 'tall',
    line: [SHIELD],
    ink: [
      SHIELD,
      by(box(6.75, 4.2, 8.25, 8.2, 0.5), box(6.8, 4.6, 8.2, 7.9, 0.5)),
      by(ring(7.5, 10, 0.9), ring(7.5, 9.7, 0.8)),
    ],
  },
  'ask-waits': { kind: 'tall', line: [SHIELD], tone: [SHIELD], ink: [HALF_SHIELD] },
  'ask-allowed': { kind: 'tall', line: [SHIELD, SHIELD_CHECK], tone: [SHIELD] },
  target: { line: [DISC, ring(7.5, 7.5, 3)], tone: [DISC], ink: [ring(7.5, 7.5, 1)] },
  globe: {
    line: [DISC, line('1.5 7.5, 13.5 7.5'), MERIDIANS],
    tone: [DISC],
    solid: { body: [DISC], cut: [box(2.1, 7, 12.9, 8), EAST, WEST] },
  },
  activity: {
    kind: 'sign',
    line: [line('1.5 7.5, 3.5 7.5, 5.5 2.5, 9.5 12.5, 11.5 7.5, 13.5 7.5', 0.6)],
  },
} satisfies Record<string, Glyph>;
