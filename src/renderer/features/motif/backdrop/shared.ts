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

/**
 * How many chat columns on screen veil the background the shell draws. While one does, the
 * background stays at full strength behind the conversation: the veil keeps the text reading.
 */
export const veils = createStore<number>(0);
