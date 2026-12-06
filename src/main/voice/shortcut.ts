import type { VoiceShortcutStatus } from '../../shared/bridge';
import { acceleratorOf, GLOBAL_TOGGLE_ACCELERATOR } from '../../shared/voice';

/** The system's name for the keys the person chose; the default when they cannot be registered. */
export function acceleratorFor(binding: string): string {
  return acceleratorOf(binding) ?? (acceleratorOf(GLOBAL_TOGGLE_ACCELERATOR) as string);
}

/** What the system-wide shortcut needs from the system: Electron's `globalShortcut` in the app. */
export interface HotKeys {
  register(accelerator: string, run: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface GlobalShortcutOptions {
  readonly keys: HotKeys;
  /** The keys asked for first (Electron's accelerator). */
  readonly accelerator: string;
  /** What a press does. */
  readonly run: () => void;
  /** The status changed. */
  readonly onStatus: (status: VoiceShortcutStatus) => void;
}

/**
 * The system-wide dictation shortcut. Another program may hold the chord when
 * Complot asks for it, and it may let go of it later: a chord that was taken
 * is asked for again whenever the person comes back to Complot ({@link retry}),
 * so freeing it in the other program is all it takes. The person may also
 * choose other keys ({@link rebind}): the old ones are let go at once.
 */
export class GlobalShortcut {
  readonly #o: GlobalShortcutOptions;
  #accelerator: string;
  #wanted = false;
  #status: VoiceShortcutStatus = 'off';

  constructor(options: GlobalShortcutOptions) {
    this.#o = options;
    this.#accelerator = options.accelerator;
  }

  get status(): VoiceShortcutStatus {
    return this.#status;
  }

  get accelerator(): string {
    return this.#accelerator;
  }

  /** Holds the chord while it is `wanted`, lets go of it otherwise. */
  apply(wanted: boolean): void {
    this.#wanted = wanted;
    if (wanted && this.#status !== 'registered') {
      this.#set(this.#register() ? 'registered' : 'taken');
    } else if (!wanted && this.#status !== 'off') {
      if (this.#status === 'registered') this.#o.keys.unregister(this.#accelerator);
      this.#set('off');
    }
  }

  /** Other keys: the old ones are let go, the new ones asked for when the shortcut is on. */
  rebind(accelerator: string): void {
    if (accelerator === this.#accelerator) return;
    if (this.#status === 'registered') this.#o.keys.unregister(this.#accelerator);
    this.#accelerator = accelerator;
    if (!this.#wanted) return;
    this.#set(this.#register() ? 'registered' : 'taken');
  }

  /** The chord was held by another program: ask for it again, it may be free now. */
  retry(): void {
    if (this.#status === 'taken') this.apply(true);
  }

  dispose(): void {
    if (this.#status === 'registered') this.#o.keys.unregister(this.#accelerator);
    this.#status = 'off';
    this.#wanted = false;
  }

  #register(): boolean {
    try {
      return this.#o.keys.register(this.#accelerator, this.#o.run);
    } catch {
      // Keys the system cannot register are as good as taken.
      return false;
    }
  }

  #set(status: VoiceShortcutStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#o.onStatus(status);
  }
}
