/**
 * The family of states: one circle, told apart by shape before colour.
 *
 *   open     a ring: something is still to happen
 *            to do (dashed) · working (a ring left open) · running (a dot) ·
 *            waiting (hands) · paused (two bars) · stopped (a stroke)
 *   settled  a solid disc: it has an answer, or asks for one
 *            done (a check) · failed (a cross) · needs you (a mark) ·
 *            partly (a dash: it ended, and not all it tried went through)
 */
import { arc, box, by, crossCut, type Glyph, line, ring, slit } from './draw';

/** The circle every state is drawn on. */
export const DISC = ring(7.5, 7.5, 6);

const CHECK = by(slit('4.6 7.9, 6.6 9.9, 10.6 5.4', 1.4), slit('5.1 7.9, 6.8 9.6, 10 5.9', 1.3));

export const STATUS = {
  'circle-check': { line: [DISC], ink: [DISC, CHECK] },
  'circle-x': {
    line: [DISC],
    ink: [DISC, crossCut(7.5, 7.5, 2, 1.4)],
  },
  'circle-minus': {
    line: [DISC],
    ink: [DISC, by(box(4.5, 6.75, 10.5, 8.25, 0.5), box(5, 6.8, 10, 8.2, 0.5))],
  },
  'circle-alert': {
    line: [DISC],
    ink: [
      DISC,
      by(box(6.75, 4, 8.25, 8.5, 0.5), box(6.8, 4.5, 8.2, 8.4, 0.5)),
      by(ring(7.5, 10.4, 0.9), ring(7.5, 10.2, 0.85)),
    ],
  },
  'circle-dashed': {
    line: Array.from({ length: 8 }, (_, step) => arc(7.5, 7.5, 6, step * 45 - 12, step * 45 + 12)),
  },
  'circle-dot': { line: [DISC], tone: [DISC], ink: [ring(7.5, 7.5, 2.5)] },
  'circle-pause': {
    line: [DISC],
    tone: [DISC],
    ink: [box(5, 5, 7, 10, 0.4), box(8, 5, 10, 10, 0.4)],
  },
  'circle-slash': {
    line: [DISC, line('4.5 10.5, 10.5 4.5')],
    tone: [DISC],
  },
  clock: {
    line: [DISC, line('7.5 4, 7.5 7.5, 9.5 9.5')],
    tone: [DISC],
  },
  loader: { line: [arc(7.5, 7.5, 6, 60, 360)], ink: [ring(7.5, 7.5, 1.5)] },
} satisfies Record<string, Glyph>;
