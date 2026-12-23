import { createStore, useStore } from '../../lib/store';
import type { DeskLanding } from '../desk/grid/props';

/**
 * Between the side panel of a project and the screen of its terminals: how a tab is named there,
 * and what the side panel asks of that screen. The Terminals view answers while it is on screen;
 * without it a tab has nowhere else to be, and the panel offers no way out.
 */
export interface DeskDoor {
  /** A tab is carried over this point of the window: shows and says where it would land. */
  readonly over: (x: number, y: number) => DeskLanding | null;
  /** The tab carried was let go, or taken back: what `over` showed goes. */
  readonly out: () => void;
  /** Gives a tab a place: where it was let go, else where there is room. False: there is none. */
  readonly put: (leaf: string, at: DeskLanding | null) => boolean;
  /** Brings forward a tab that stands there, its page turned to. False: it stands nowhere. */
  readonly show: (leaf: string) => boolean;
  /** Takes a tab's place away, on every screen it stands on. */
  readonly take: (leaf: string) => void;
  /** Brings forward the terminal that runs a session of the `terminal` domain. False: none does. */
  readonly terminal: (sessionId: string) => boolean;
}

const door = createStore<DeskDoor | null>(null);

/** Called by the Terminals view when it comes on screen. Returns the undo. */
export function registerDeskDoor(next: DeskDoor): () => void {
  door.set(next);
  return () => {
    if (door.get() === next) door.set(null);
  };
}

export const deskDoor = (): DeskDoor | null => door.get();

export function useDeskDoor(): DeskDoor | null {
  return useStore(door);
}

/** The leaf of a tab among the terminals: `files` of two projects can stand on one screen. */
export const tabLeaf = (projectId: string, tabId: string): string => `tab:${projectId}/${tabId}`;

export interface TabLeafParts {
  readonly projectId: string;
  readonly tabId: string;
}

/** Null for a leaf that is no tab (a terminal). */
export function readTabLeaf(leaf: string): TabLeafParts | null {
  const parts = /^tab:([^/]+)\/(.+)$/.exec(leaf);
  return parts === null ? null : { projectId: parts[1] as string, tabId: parts[2] as string };
}
