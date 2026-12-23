/**
 * Timings the scripts need (the stylesheet side lives in tokens.css).
 * Milliseconds. Keep the two in step with docs/design.md §2.5.
 */
export const MOTION = {
  /** A tooltip waits this long the first time. */
  tipDelay: 500,
  /** After one tooltip closed, the next ones in the same toolbar are instant for this long. */
  tipGroupWindow: 400,
  /** Hover intent before a submenu opens. */
  submenuDelay: 100,
  /** A toast stays this long, then leaves by itself. */
  toastLife: 4000,
  /** One that offers something to press (Undo): time to read it, decide and get there. */
  toastLifeAction: 8000,
  /** A failure stays longer, long enough to be read twice; it leaves by itself too. */
  toastLifeError: 10_000,
  /** While other toasts wait their turn, the one on screen stays only this long. */
  toastLifeBusy: 2000,
  /** The same for a failure, or for one with something to press: read once, and reached. */
  toastLifeErrorBusy: 4000,
  /** --dur-toast-exit: a toast is removed after its fade. */
  toastExit: 200,
  /** The copy glyph stays a check this long. */
  copyConfirm: 1500,
  /** A skeleton appears only after this long… */
  skeletonDelay: 200,
  /** …and once shown, stays at least this long. */
  skeletonMin: 400,
  /** --dur-3: panels and the sidebar commit their layout after the slide. */
  slide: 200,
  /** --dur-swap: a change of section; the one that leaves is put away after it. */
  swap: 180,
  /**
   * An answer being written grows on this beat of the window's pace, sixty-four a second: an
   * eighth of the working sign's, so every eighth one is the sign's own picture. A beat draws
   * only when it shows a word more.
   */
  textBeat: 15.625,
  /** A word of it stands four beats in each of the two lighter inks it comes in with. */
  wordInk: 62.5,
  /** Words that change by themselves (the step under way) stand at least this long. */
  calmWords: 420,
  /** One frame of a stepped spinner: 12 frames at 10 fps. */
  spinnerFrame: 100,
  /** A terminal of the Terminals view going to its place, or a page of them passing, on --ease-move. */
  place: 280,
  /** What is in a new place comes in over this; the place is there at once. */
  placeIn: 160,
  /** The mark of where a terminal would land follows the pointer from place to place. */
  landing: 120,
  /** A busy control is busy at least this long, and its turning glyph turns once in it. */
  busyMin: 800,
} as const;
