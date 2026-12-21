/** Branches and pull requests: rings of one size on a one-pixel track. */
import { by, type Glyph, line, ring, type Shape } from './draw';

const knot = (x: number, y: number): Shape => ring(x, y, 2);
const TOP_LEFT = knot(3.5, 3.5);
const TOP_RIGHT = knot(11.5, 3.5);
const LOW_LEFT = knot(3.5, 11.5);
const LOW_RIGHT = knot(11.5, 11.5);

const joined = (knots: readonly Shape[], ...tracks: readonly Shape[]): Glyph => ({
  kind: 'sign',
  line: [...knots, ...tracks],
  tone: knots,
});

/** The left track of a pull request: its base. */
const BASE = [TOP_LEFT, LOW_LEFT];
const BASE_LINE = line('3.5 5.5, 3.5 9.5');

export const GIT = {
  'git-branch': joined(
    [LOW_LEFT, TOP_RIGHT],
    line('3.5 1.5, 3.5 9.5'),
    line('11.5 5.5, 11.5 8.5, 3.5 8.5', 3),
  ),
  'git-branch-plus': joined(
    [LOW_LEFT, TOP_RIGHT],
    line('3.5 1.5, 3.5 9.5'),
    line('11.5 5.5, 11.5 8.5, 3.5 8.5', 3),
    by(line('11.5 9.5, 11.5 13.5'), line('11.5 9.5, 11.5 11.5')),
    by(line('9.5 11.5, 13.5 11.5'), line('10.5 10.5, 12.5 10.5')),
  ),
  'git-commit': joined([ring(7.5, 7.5, 3)], line('1.5 7.5, 4.5 7.5'), line('10.5 7.5, 13.5 7.5')),
  'git-merge': joined(
    [TOP_LEFT, LOW_RIGHT],
    line('3.5 5.5, 3.5 13.5'),
    line('3.5 5.5, 3.5 11.5, 9.5 11.5', 5),
  ),
  'git-fork': joined(
    [TOP_LEFT, TOP_RIGHT, knot(7.5, 11.5)],
    line('3.5 5.5, 3.5 7.5, 11.5 7.5, 11.5 5.5', 2),
    line('7.5 7.5, 7.5 9.5'),
  ),
  'git-compare': joined(
    [TOP_LEFT, LOW_RIGHT],
    line('7.5 3.5, 11.5 3.5, 11.5 9.5', 2.5),
    line('7.5 11.5, 3.5 11.5, 3.5 5.5', 2.5),
  ),
  'git-pull-request': joined(
    [...BASE, LOW_RIGHT],
    BASE_LINE,
    line('7.5 3.5, 11.5 3.5, 11.5 9.5', 2.5),
  ),
  'git-pull-request-arrow': joined(
    [...BASE, LOW_RIGHT],
    BASE_LINE,
    line('7.5 3.5, 11.5 3.5, 11.5 9.5', 2.5),
    by(line('9.5 1.5, 7.5 3.5, 9.5 5.5'), line('9.5 2.5, 7.5 4.5, 9.5 6.5')),
  ),
  'git-pull-request-closed': joined(
    [...BASE, LOW_RIGHT],
    BASE_LINE,
    line('11.5 7.5, 11.5 9.5'),
    line('9.5 1.5, 13.5 5.5'),
    line('13.5 1.5, 9.5 5.5'),
  ),
  'git-pull-request-draft': joined(
    [...BASE, LOW_RIGHT],
    BASE_LINE,
    by(line('11.5 2.5, 11.5 3.5'), line('10.5 3.5, 10.5 4')),
    by(line('11.5 6.5, 11.5 7.5'), line('10.5 6.5, 10.5 7')),
  ),
  'git-graph': joined(
    [TOP_LEFT, LOW_LEFT, knot(11.5, 7.5)],
    line('3.5 5.5, 3.5 9.5'),
    line('3.5 7.5, 9.5 7.5'),
  ),
} satisfies Record<string, Glyph>;
