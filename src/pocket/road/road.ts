/**
 * The way to the computer, for the whole page: the one connection, and what the page draws of it.
 */
import { useSyncExternalStore } from 'react';
import { type Connection, connect } from '../connection';

declare global {
  /** The stand-in computer of a development page (`dev/`), put here before anything asks. */
  var complotStandIn: Connection | undefined;
}

export const road: Connection =
  (import.meta.env.COMPLOT_DEV_PAGES ? globalThis.complotStandIn : undefined) ?? connect();

export interface RoadView {
  readonly status: Connection['status'];
  readonly number: string | null;
  readonly lastSeen: number | null;
  readonly name: string | null;
  readonly push: Connection['push']['state'];
}

const read = (): RoadView => ({
  status: road.status,
  number: road.number,
  lastSeen: road.lastSeen,
  name: road.computer.name,
  push: road.push.state,
});

let view = read();

/** The same object while nothing of it changed. */
function now(): RoadView {
  const next = read();
  const keys = Object.keys(next) as (keyof RoadView)[];
  if (keys.some((key) => next[key] !== view[key])) view = next;
  return view;
}

const subscribe = (listener: () => void): (() => void) => road.onStatus(listener);

export function useRoad(): RoadView {
  return useSyncExternalStore(subscribe, now);
}
