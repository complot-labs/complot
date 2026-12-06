import type { VoiceShortcutStatus } from '../../shared/bridge';

/** What the system-wide shortcut needs from the system: Electron's `globalShortcut` in the app. */
export interface HotKeys {
  register(accelerator: string, run: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface GlobalShortcutOptions {
  readonly keys: HotKeys;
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
 * so freeing it in the other program is all it takes.
 */
export class GlobalShortcut {
  readonly #o: GlobalShortcutOptions;
  #status: VoiceShortcutStatus = 'off';

  constructor(options: GlobalShortcutOptions) {
    this.#o = options;
  }

  get status(): VoiceShortcutStatus {
    return this.#status;
  }

  /** Holds the chord while it is `wanted`, lets go of it otherwise. */
  apply(wanted: boolean): void {
    if (wanted && this.#status !== 'registered') {
      const ok = this.#o.keys.register(this.#o.accelerator, this.#o.run);
      this.#set(ok ? 'registered' : 'taken');
    } else if (!wanted && this.#status !== 'off') {
      if (this.#status === 'registered') this.#o.keys.unregister(this.#o.accelerator);
      this.#set('off');
    }
  }

  /** The chord was held by another program: ask for it again, it may be free now. */
  retry(): void {
    if (this.#status === 'taken') this.apply(true);
  }

  dispose(): void {
    if (this.#status === 'registered') this.#o.keys.unregister(this.#o.accelerator);
    this.#status = 'off';
  }

  #set(status: VoiceShortcutStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#o.onStatus(status);
  }
}
