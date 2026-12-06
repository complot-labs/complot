import { MOTION, TOAST_LIMIT } from '../styles/motion';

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
  /** A toast with the id of one already shown replaces it instead of stacking. */
  readonly id?: string;
  /**
   * Stays until dismissed. Nothing does by default, a failure included: a toast that stays
   * stands over the app until someone closes it. For the rare line that must not be missed.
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
  get(): readonly ToastEntry[];
  subscribe(listener: () => void): () => void;
  push(input: ToastInput): string;
  dismiss(id: string): void;
  /** Stops the clocks for a reason (`hover`, `focus`, `blur`); they resume when every reason is gone. */
  pause(reason: string): void;
  resume(reason: string): void;
  /**
   * Holds the queue for a reason (`modal`: a dialog is open, and a toast never draws over
   * one). The clocks stop, and what arrives waits instead of showing. Everything goes on,
   * each waiting toast with a whole life, when every reason is gone.
   */
  hold(reason: string): void;
  release(reason: string): void;
}

interface Live {
  entry: ToastEntry;
  remaining: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export interface ToastQueueOptions {
  readonly limit?: number;
  readonly life?: number;
  /** How long a failure stays. */
  readonly errorLife?: number;
  readonly exit?: number;
}

/**
 * At most `limit` toasts are shown; the rest wait their turn. A toast lives
 * `life` ms of unpaused time (a failure `errorLife`), then fades for `exit` ms
 * and makes room.
 */
export function createToastQueue(options: ToastQueueOptions = {}): ToastQueue {
  const limit = options.limit ?? TOAST_LIMIT;
  const life = options.life ?? MOTION.toastLife;
  const errorLife = options.errorLife ?? MOTION.toastLifeError;
  const lifeOf = (entry: ToastEntry): number => (entry.tone === 'error' ? errorLife : life);
  const exit = options.exit ?? MOTION.toastExit;
  const shown: Live[] = [];
  const waiting: ToastEntry[] = [];
  const pauses = new Set<string>();
  const holds = new Set<string>();
  const listeners = new Set<() => void>();
  let snapshot: readonly ToastEntry[] = [];
  let serial = 0;

  const emit = (): void => {
    snapshot = shown.map((live) => live.entry);
    for (const listener of [...listeners]) listener();
  };

  const arm = (live: Live): void => {
    if (live.entry.sticky || live.entry.leaving || live.timer !== undefined) return;
    if (pauses.size > 0 || holds.size > 0) return;
    live.startedAt = Date.now();
    live.timer = setTimeout(() => {
      live.timer = undefined;
      dismiss(live.entry.id);
    }, live.remaining);
  };

  const disarm = (live: Live): void => {
    if (live.timer === undefined) return;
    clearTimeout(live.timer);
    live.timer = undefined;
    live.remaining = Math.max(0, live.remaining - (Date.now() - live.startedAt));
  };

  const show = (entry: ToastEntry): void => {
    const live: Live = { entry, remaining: lifeOf(entry), startedAt: 0, timer: undefined };
    shown.push(live);
    arm(live);
  };

  /** Fills the free places from the waiting line, oldest first. Nothing joins while held. */
  const promote = (): boolean => {
    let any = false;
    while (holds.size === 0 && shown.length < limit) {
      const next = waiting.shift();
      if (next === undefined) break;
      show(next);
      any = true;
    }
    return any;
  };

  const dismiss = (id: string): void => {
    const queued = waiting.findIndex((entry) => entry.id === id);
    if (queued >= 0) {
      waiting.splice(queued, 1);
      return;
    }
    const live = shown.find((item) => item.entry.id === id);
    if (live === undefined || live.entry.leaving) return;
    disarm(live);
    live.entry = { ...live.entry, leaving: true };
    emit();
    setTimeout(() => {
      const index = shown.indexOf(live);
      if (index >= 0) shown.splice(index, 1);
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
      const live = shown.find((item) => item.entry.id === entry.id && !item.entry.leaving);
      const queued = waiting.findIndex((item) => item.id === entry.id);
      if (live !== undefined) {
        // The same subject again: new words, a fresh clock, the same place.
        disarm(live);
        live.entry = entry;
        live.remaining = lifeOf(entry);
        arm(live);
      } else if (queued >= 0) {
        waiting[queued] = entry;
        return entry.id;
      } else if (shown.length < limit && holds.size === 0) {
        show(entry);
      } else {
        waiting.push(entry);
        return entry.id;
      }
      emit();
      return entry.id;
    },
    dismiss,
    pause: (reason) => {
      for (const live of shown) disarm(live);
      pauses.add(reason);
    },
    resume: (reason) => {
      if (!pauses.delete(reason)) return;
      for (const live of shown) arm(live);
    },
    hold: (reason) => {
      for (const live of shown) disarm(live);
      holds.add(reason);
    },
    release: (reason) => {
      if (!holds.delete(reason)) return;
      for (const live of shown) arm(live);
      if (promote()) emit();
    },
  };
}
