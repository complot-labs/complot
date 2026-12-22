import { MOTION } from '../styles/motion';

export type ToastTone = 'neutral' | 'ok' | 'error';

export interface ToastAction {
  /** One word: "Undo", "Retry", "Open". */
  readonly label: string;
  readonly run: () => void;
}

export interface ToastInput {
  /** One line. */
  readonly text: string;
  /**
   * What the line is about, when that is a name of its own (a thread's): it is
   * written first and cut on its own, so a long line never takes the name away.
   */
  readonly about?: string;
  readonly tone?: ToastTone;
  readonly action?: ToastAction;
  /** A toast with the id of one already shown replaces it instead of joining the line. */
  readonly id?: string;
  /**
   * Stays until dismissed. Nothing does by default, a failure included: a toast that stays
   * holds the one place there is until someone closes it. For the rare line that must not be
   * missed.
   */
  readonly sticky?: boolean;
}

export interface ToastEntry {
  readonly id: string;
  readonly text: string;
  readonly about: string | undefined;
  readonly tone: ToastTone;
  readonly action: ToastAction | undefined;
  readonly sticky: boolean;
  /** Fading out; it is removed when the fade ends. */
  readonly leaving: boolean;
}

export interface ToastQueue {
  /** What is on screen: nothing or one toast. Never more. */
  get(): readonly ToastEntry[];
  subscribe(listener: () => void): () => void;
  push(input: ToastInput): string;
  dismiss(id: string): void;
  /**
   * Renames what a toast on screen or waiting is about (a thread renamed meanwhile), keeping
   * its clock and its place. A toast about nothing is left alone. False when there is no such
   * toast any more: nothing comes back.
   */
  rename(id: string, about: string): boolean;
  /** Stops the clock for a reason (`hover`, `focus`, `blur`); it resumes when every reason is gone. */
  pause(reason: string): void;
  resume(reason: string): void;
  /**
   * Holds the line for a reason (`modal`: a dialog is open, and a toast never draws over
   * one). The clock stops, and what arrives waits instead of showing. Everything goes on
   * when every reason is gone.
   */
  hold(reason: string): void;
  release(reason: string): void;
}

interface Live {
  entry: ToastEntry;
  /** Unpaused time on screen so far. */
  shownFor: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export interface ToastQueueOptions {
  /** How long a toast stays when nothing waits behind it. */
  readonly life?: number;
  /** The same for one that offers something to press. */
  readonly actionLife?: number;
  /** The same for a failure. */
  readonly errorLife?: number;
  /** How long a toast stays while others wait behind it. */
  readonly busyLife?: number;
  /** The same for a failure, or for one that offers something to press. */
  readonly busyErrorLife?: number;
  readonly exit?: number;
}

/**
 * One toast is on screen at a time; the rest wait their turn, in the order they came. A toast
 * stays `life` ms of unpaused time (one with something to press `actionLife`, a failure
 * `errorLife`), or only `busyLife` (the other two `busyErrorLife`) while others wait behind it, then fades for `exit` ms and the next takes its place. Closing
 * the one on screen brings the next after the fade alone.
 */
export function createToastQueue(options: ToastQueueOptions = {}): ToastQueue {
  const life = options.life ?? MOTION.toastLife;
  const actionLife = options.actionLife ?? MOTION.toastLifeAction;
  const errorLife = options.errorLife ?? MOTION.toastLifeError;
  const busyLife = options.busyLife ?? MOTION.toastLifeBusy;
  const busyErrorLife = options.busyErrorLife ?? MOTION.toastLifeErrorBusy;
  const exit = options.exit ?? MOTION.toastExit;
  let live: Live | null = null;
  const waiting: ToastEntry[] = [];
  const pauses = new Set<string>();
  const holds = new Set<string>();
  const listeners = new Set<() => void>();
  let snapshot: readonly ToastEntry[] = [];
  let serial = 0;

  const emit = (): void => {
    snapshot = live === null ? [] : [live.entry];
    for (const listener of [...listeners]) listener();
  };

  /** How long this toast stays in all, as the line behind it stands now. */
  const lifeOf = (entry: ToastEntry): number => {
    const busy = waiting.length > 0;
    if (entry.tone === 'error') return busy ? busyErrorLife : errorLife;
    if (entry.action !== undefined) return busy ? busyErrorLife : actionLife;
    return busy ? busyLife : life;
  };

  const arm = (): void => {
    const shown = live;
    if (shown === null || shown.timer !== undefined) return;
    if (shown.entry.sticky || shown.entry.leaving) return;
    if (pauses.size > 0 || holds.size > 0) return;
    shown.startedAt = Date.now();
    shown.timer = setTimeout(
      () => {
        shown.timer = undefined;
        dismiss(shown.entry.id);
      },
      Math.max(0, lifeOf(shown.entry) - shown.shownFor),
    );
  };

  const disarm = (): void => {
    if (live === null || live.timer === undefined) return;
    clearTimeout(live.timer);
    live.timer = undefined;
    live.shownFor += Date.now() - live.startedAt;
  };

  /** The line behind changed: the one on screen takes the clock that goes with it. */
  const retime = (): void => {
    disarm();
    arm();
  };

  const show = (entry: ToastEntry): void => {
    live = { entry, shownFor: 0, startedAt: 0, timer: undefined };
    arm();
  };

  /** Puts the oldest waiting toast in the free place. Nothing shows while held. */
  const promote = (): boolean => {
    if (holds.size > 0 || live !== null) return false;
    const next = waiting.shift();
    if (next === undefined) return false;
    show(next);
    return true;
  };

  const dismiss = (id: string): void => {
    const queued = waiting.findIndex((entry) => entry.id === id);
    if (queued >= 0) {
      waiting.splice(queued, 1);
      retime();
      return;
    }
    const shown = live;
    if (shown === null || shown.entry.id !== id || shown.entry.leaving) return;
    disarm();
    shown.entry = { ...shown.entry, leaving: true };
    emit();
    setTimeout(() => {
      if (live === shown) live = null;
      promote();
      emit();
    }, exit);
  };

  return {
    get: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push: (input) => {
      const tone = input.tone ?? 'neutral';
      const entry: ToastEntry = {
        id: input.id ?? `toast-${++serial}`,
        text: input.text,
        about: input.about,
        tone,
        action: input.action,
        sticky: input.sticky ?? false,
        leaving: false,
      };
      if (live !== null && live.entry.id === entry.id && !live.entry.leaving) {
        // The same subject again: new words, a fresh clock, the same place.
        disarm();
        live.entry = entry;
        live.shownFor = 0;
        arm();
        emit();
        return entry.id;
      }
      const queued = waiting.findIndex((item) => item.id === entry.id);
      if (queued >= 0) {
        waiting[queued] = entry;
        return entry.id;
      }
      if (live === null && holds.size === 0) {
        show(entry);
        emit();
        return entry.id;
      }
      waiting.push(entry);
      // Someone waits now: the one on screen leaves sooner.
      retime();
      return entry.id;
    },
    dismiss,
    rename: (id, about) => {
      if (live !== null && live.entry.id === id) {
        if (live.entry.about === undefined) return false;
        if (live.entry.about !== about) {
          live.entry = { ...live.entry, about };
          emit();
        }
        return true;
      }
      const queued = waiting.findIndex((entry) => entry.id === id);
      const entry = waiting[queued];
      if (entry === undefined || entry.about === undefined) return false;
      waiting[queued] = { ...entry, about };
      return true;
    },
    pause: (reason) => {
      disarm();
      pauses.add(reason);
    },
    resume: (reason) => {
      if (!pauses.delete(reason)) return;
      arm();
    },
    hold: (reason) => {
      disarm();
      holds.add(reason);
    },
    release: (reason) => {
      if (!holds.delete(reason)) return;
      arm();
      if (promote()) emit();
    },
  };
}
