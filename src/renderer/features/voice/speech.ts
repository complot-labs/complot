import { VOICE_PORT_MESSAGE } from '../../../shared/bridge';
import type { FromSpeech, ToSpeech } from '../../../shared/voice';
import { bridge } from '../../lib/bridge';

/**
 * The window's line to the speech process. Main starts that process the
 * first time a port is asked for, never before; it leaves by itself when idle
 * and a later message asks for a new one.
 */

export type SpeechEvent = FromSpeech | { readonly type: 'down'; readonly crashed: boolean };

const PORT_TIMEOUT_MS = 15_000;

class SpeechClient {
  #port: MessagePort | null = null;
  #waiting: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  #installed = false;
  readonly #listeners = new Set<(event: SpeechEvent) => void>();

  get connected(): boolean {
    return this.#port !== null;
  }

  on(listener: (event: SpeechEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Resolves once a port is open (asking main for one if needed). */
  connect(): Promise<void> {
    if (this.#port !== null) return Promise.resolve();
    this.#install();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting = this.#waiting.filter((waiter) => waiter.resolve !== done);
        reject(new Error('The speech process did not start'));
      }, PORT_TIMEOUT_MS);
      const done = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const first = this.#waiting.length === 0;
      this.#waiting.push({
        resolve: done,
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      if (first) bridge.voice.requestPort();
    });
  }

  /**
   * Posts a message; audio is copied, never transferred: the speech process
   * receives null for a message whose buffer was in the transfer list
   * (only ports can be transferred to a utility process).
   */
  send(message: ToSpeech): boolean {
    if (this.#port === null) return false;
    this.#port.postMessage(message);
    return true;
  }

  #install(): void {
    if (this.#installed) return;
    this.#installed = true;
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown } | null;
      const port = event.ports[0];
      if (data?.type !== VOICE_PORT_MESSAGE || port === undefined) return;
      this.#port?.close();
      this.#port = port;
      port.onmessage = (message: MessageEvent<FromSpeech>) => this.#emit(message.data);
      port.start();
      const waiting = this.#waiting;
      this.#waiting = [];
      for (const waiter of waiting) waiter.resolve();
    });
    bridge.voice.onDown(({ crashed }) => {
      this.#port?.close();
      this.#port = null;
      this.#emit({ type: 'down', crashed });
    });
  }

  #emit(event: SpeechEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}

export const speech = new SpeechClient();
