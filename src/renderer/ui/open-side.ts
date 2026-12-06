import { createContext, useContext } from 'react';
import type { Side } from './Tooltip';

/**
 * Which way the surfaces of a region open: toward the room. A dock standing at
 * the bottom of its stage opens upward; the same dock standing mid-stage, with
 * its heading above it, opens downward and covers nothing a person is reading.
 * The region says; its menus ask.
 */
const OpenSide = createContext<Side | null>(null);

export const OpenSideProvider = OpenSide.Provider;

/** The side the region opens toward, or `usual` where no region says. */
export function useOpenSide(usual: Side): Side {
  return useContext(OpenSide) ?? usual;
}
