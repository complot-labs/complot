/**
 * What happens in an agent's conversation when an app it was using stops
 * taking its sign-in: one card where it stopped, whose press renews the
 * sign-in, and the agent's work goes on after it by itself.
 *
 * The card is a notice about the app (`subject` `{ kind: 'app', id }`), so the
 * conversation itself remembers who was waiting: nothing is kept here, and a
 * sign-in renewed after the app was closed still finds them.
 */
import type { ConnectedApp } from '../../shared/agents';
import type { Item, Notice } from '../../shared/sessions';

/** The card's code while the app waits for the person, and once it is back. */
export const APP_LAPSED = 'appLapsed';
export const APP_RENEWED = 'appRenewed';

/** How far back a conversation is looked at for a card that still waits. */
const LOOK_BACK = 60;

export interface AppLapsesOptions {
  readonly items: (threadId: string, limit: number) => readonly Item[];
  readonly note: (threadId: string, notice: Notice, replace: string | null) => string | null;
  /** The conversations of the agents an app reaches. */
  readonly threadsOf: (app: ConnectedApp) => readonly string[];
  /**
   * Tells the agent of a conversation that the app is back (its next message). `moved`: something
   * else was said there since it stopped, so the work it stopped is not what to go on with.
   */
  readonly resume: (threadId: string, app: ConnectedApp, moved: boolean) => Promise<void>;
  readonly words: () => {
    readonly appStopped: (app: string) => string;
    readonly appAsked: (app: string) => string;
  };
}

/** The agent reads this in place of a result: what happened, and that asking is not its job. */
export function stoppedWords(name: string): string {
  return `${name} stopped letting the app in. The person already sees a card in this conversation to put it right, so do not ask them to. Finish what you can without ${name} and end your turn; a message arrives here as soon as it works again.`;
}

export class AppLapses {
  readonly #o: AppLapsesOptions;
  readonly #last = new Map<string, string>();

  constructor(options: AppLapsesOptions) {
    this.#o = options;
  }

  /** An agent's call found the app lapsed: the card, once per conversation while it waits. */
  met(threadId: string, app: ConnectedApp): void {
    this.#last.set(app.id, threadId);
    if (this.#waiting(threadId, app.id) !== null) return;
    this.#o.note(threadId, this.#notice(APP_LAPSED, app), null);
  }

  /** The conversation an app was last found lapsed in, taken once; null when none was. */
  whereMet(appId: string): string | null {
    const threadId = this.#last.get(appId) ?? null;
    this.#last.delete(appId);
    return threadId;
  }

  /** The app works again: every conversation whose card waited for it goes on. */
  async renewed(app: ConnectedApp): Promise<void> {
    for (const threadId of this.#o.threadsOf(app)) {
      const card = this.#waiting(threadId, app.id);
      if (card === null) continue;
      this.#o.note(threadId, this.#notice(APP_RENEWED, app), card.id);
      await this.#o.resume(threadId, app, card.moved);
    }
  }

  /** The card of this app that still waits in a conversation, if any. */
  #waiting(threadId: string, appId: string): { id: string; moved: boolean } | null {
    const items = this.#o.items(threadId, LOOK_BACK);
    let moved = false;
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (item?.kind === 'user') moved = true;
      if (item?.kind !== 'notice') continue;
      const { subject, code } = item.notice;
      if (subject?.kind !== 'app' || subject.id !== appId) continue;
      return code === APP_LAPSED ? { id: item.id, moved } : null;
    }
    return null;
  }

  #notice(code: string, app: ConnectedApp): Notice {
    const words = this.#o.words();
    return {
      level: code === APP_LAPSED ? 'warn' : 'info',
      code,
      // Settled, it says what happened there; the message that follows says it is back.
      text: code === APP_LAPSED ? words.appStopped(app.name) : words.appAsked(app.name),
      resetsAt: null,
      subject: { kind: 'app', id: app.id },
    };
  }
}
