import { createStore } from '../../../lib/store';

/** A rectangle in CSS pixels. */
export interface BackdropZone {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What an empty thread on screen tells the background the shell draws behind
 * everything (the translucent window): where it must stay clear, in window
 * coordinates, and whether the person is writing. Nothing while no empty
 * thread is on screen: the background then rests quieter behind the reading.
 */
export interface StageNote {
  readonly zones: readonly BackdropZone[];
  readonly calm: boolean;
}

export const stageNote = createStore<StageNote | undefined>(undefined);

/** Where a chat column's veil stands across the window, in CSS pixels (its eased sides included). */
export interface VeilBox {
  readonly left: number;
  readonly right: number;
}

/**
 * The chat columns on screen that veil the background the shell draws, newest last. While one
 * does, the background stays at full strength behind the conversation and draws the veil there:
 * the veil is part of the background, so it runs the window's whole height with no edge.
 */
export const veils = createStore<readonly VeilBox[]>([]);
