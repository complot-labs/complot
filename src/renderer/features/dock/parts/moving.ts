import { createContext, useContext } from 'react';

/**
 * Whether the tab a component is drawn in is on its way to another place among the terminals: a
 * page in it is drawn as its picture until it has arrived. Never true in the panel.
 */
export const Moving = createContext(false);

export const useMoving = (): boolean => useContext(Moving);
