/** Every glyph of the set that is drawn by hand on its own grid, by name. */
import { BASIC } from './basic';
import type { Glyph } from './draw';
import { FILES } from './files';
import { GIT } from './git';
import { MORE } from './more';
import { PEOPLE } from './people';
import { STATUS } from './status';
import { THINGS } from './things';

export const DRAWN = {
  ...BASIC,
  ...FILES,
  ...GIT,
  ...MORE,
  ...PEOPLE,
  ...STATUS,
  ...THINGS,
} as const satisfies Record<string, Glyph>;

export type DrawnName = keyof typeof DRAWN;
