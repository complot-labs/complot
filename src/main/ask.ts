import type { Logger } from '../node/log';
import type { WindowQuestion } from '../shared/bridge';

/** A question before something that stops work: the thing named, what is lost, the two answers. */
export type Question = Omit<WindowQuestion, 'id'>;

/** The window the question is asked in, as much of it as asking needs. */
export interface AskTarget {
  /** False when the page cannot be told anything now (gone, crashed, still loading). */
  ready(): boolean;
  /** Brings the window to the front. */
  show(): void;
  /** Hands the page a question to draw, or (`null`) takes back the one with this id. */
  send(id: number, question: Question | null): void;
  /** Calls back when the page goes away; the returned function stops listening. */
  onGone(listener: () => void): () => void;
}

export interface WindowAsker {
  /**
   * Asks in the window's own dialog. `true` or `false` is the person's answer; `undefined`
   * means the window could not ask, and the caller asks with the system's box instead.
   */
  ask(question: Question): Promise<boolean | undefined>;
  /** What the page said about a question: it is on screen, or its answer. */
  answer(payload: unknown): void;
}

/** How long the page has to say the question is on screen before the system's box is used. */
export const SHOWN_MS = 1500;

/**
 * Questions main has to ask (quit while something works, restart for an update) are asked in
 * the app's own dialog: the system's box follows neither the theme nor the design. The box
 * stays as the way out when there is no page to ask in.
 */
export function createWindowAsker(options: {
  readonly target: () => AskTarget | undefined;
  readonly log: Logger;
}): WindowAsker {
  let next = 1;
  let open: {
    readonly id: number;
    shown(): void;
    settle(answer: boolean | undefined): void;
  } | null = null;

  return {
    ask(question) {
      const target = options.target();
      if (target === undefined || !target.ready()) return Promise.resolve(undefined);
      // One question at a time: a second one answers the first with "no".
      open?.settle(false);
      const id = next++;
      return new Promise((resolve) => {
        let timer: NodeJS.Timeout | null = setTimeout(() => {
          options.log.warn('the window did not show the question in time');
          settle(undefined);
        }, SHOWN_MS);
        const settle = (answer: boolean | undefined): void => {
          if (open?.id !== id) return;
          open = null;
          if (timer !== null) clearTimeout(timer);
          stop();
          // Not answered there: whatever the page drew of it is taken back.
          if (answer === undefined && target.ready()) target.send(id, null);
          resolve(answer);
        };
        const stop = target.onGone(() => settle(undefined));
        open = {
          id,
          shown: () => {
            if (timer !== null) clearTimeout(timer);
            timer = null;
          },
          settle,
        };
        target.show();
        target.send(id, question);
      });
    },
    answer(payload) {
      if (typeof payload !== 'object' || payload === null) return;
      const { id, answer } = payload as { id?: unknown; answer?: unknown };
      if (open === null || id !== open.id) return;
      if (answer === 'shown') open.shown();
      else if (answer === 'yes') open.settle(true);
      else if (answer === 'no') open.settle(false);
    },
  };
}
