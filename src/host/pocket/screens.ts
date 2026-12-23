import type { Logger } from '../../node/log';
import { agentProfile } from '../../shared/browser';
import {
  POCKET_SCREEN,
  type PocketActed,
  type PocketField,
  type PocketKey,
  type PocketScreen,
} from '../../shared/pocket';
import type { FrameHead } from '../../shared/pocket-frame';
import { RpcError } from '../../shared/rpc/errors';
import type { ScreenLook, ScreensService } from '../browser/service';

/**
 * An agent's browser on a paired phone: which one each page looks at, and which phone has a page
 * in its hands. The browser domain draws and acts (`src/host/browser/screens.ts`); here is only
 * what is a phone's. Pictures go to the one socket that looks, one at a time. A hold belongs to
 * the phone, not to its socket: a phone that changes network keeps it, one that is gone for a
 * minute, or is removed, gives it back.
 */

/** Where a phone's page hears of the browser it looks at. */
export interface ScreenLine {
  picture(head: FrameHead, jpeg: Uint8Array): void;
  tell(topic: 'pocket.screenChanged' | 'pocket.screenActed', payload: unknown): void;
}

/** What one page of a phone asks of it; its gate has read every value (`gate.ts`). */
export interface ScreenSide {
  look(agentId: string | null, width: number): PocketScreen | null;
  take(tabId: string): PocketScreen;
  give(tabId: string, signedIn: boolean): Promise<PocketScreen>;
  tap(tabId: string, x: number, y: number): Promise<PocketField | null>;
  scroll(tabId: string, x: number, y: number, dx: number, dy: number): Promise<void>;
  type(tabId: string, remove: number, text: string): Promise<void>;
  key(tabId: string, key: PocketKey): Promise<PocketField | null>;
  choose(tabId: string, index: number): Promise<void>;
  go(tabId: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void>;
  open(tabId: string, url: string): Promise<void>;
}

interface Looking {
  readonly agentId: string;
  readonly look: ScreenLook;
  width: number;
  /** The picture that left and was not drawn yet. */
  frame: number;
  waits: boolean;
}

export interface PhoneScreensOptions {
  readonly log: Logger;
  /** Undefined: this host has no browser (tests, a script). */
  readonly browser: () => ScreensService | undefined;
  /** Some phone has a page now, or none does any more. */
  readonly onHolding?: () => void;
  /**
   * Gives back a page the person was asked to sign in on, as the window does: a site they signed
   * in to is one where the agent asks before it acts.
   */
  readonly finishSignIn: (tabId: string, signedIn: boolean) => Promise<unknown>;
}

const none = (): never => {
  throw new RpcError('pocket.not_found', 'No page is open there');
};

/** One page of a phone, while its socket is open. */
export class PhoneScreen implements ScreenSide {
  readonly phoneId: string;
  readonly #owner: PhoneScreens;
  readonly #line: ScreenLine;
  #looking: Looking | null = null;
  /** Put away, or closed: nothing is looked at until it is back. */
  #away = false;
  #frame = 0;

  constructor(owner: PhoneScreens, phoneId: string, line: ScreenLine) {
    this.#owner = owner;
    this.phoneId = phoneId;
    this.#line = line;
  }

  get looks(): boolean {
    return this.#looking !== null;
  }

  look(agentId: string | null, width: number): PocketScreen | null {
    if (agentId === null) {
      this.#leave();
      return null;
    }
    if (this.#away) throw new RpcError('pocket.away', 'The page is not on the phone’s screen');
    const now = this.#looking;
    if (now !== null && now.agentId === agentId) {
      if (now.width !== width) {
        now.width = width;
        now.look.resize(width);
      }
      // The page asks as it comes back: a picture it never drew is not waited for.
      now.waits = false;
      now.look.ready();
      return this.#screen(now);
    }
    now?.look.close();
    this.#looking = null;
    const look = this.#owner.browser.look({
      profile: agentProfile(agentId),
      by: this.phoneId,
      width,
      onFrame: ({ tabId, width: wide, height, jpeg }) => {
        const looking = this.#looking;
        if (looking === null || looking.look !== look || looking.waits) return;
        looking.waits = true;
        looking.frame = ++this.#frame;
        this.#line.picture({ frame: looking.frame, tabId, width: wide, height }, jpeg);
      },
      onPage: () => {
        const looking = this.#looking;
        if (looking?.look === look) {
          // It may have lost the page: the window took it, or it closed.
          this.#owner.changed(this.phoneId);
          this.#line.tell('pocket.screenChanged', this.#screen(looking));
        }
      },
      onActed: (acted: PocketActed) => {
        if (this.#looking?.look === look) this.#line.tell('pocket.screenActed', acted);
      },
    });
    this.#looking = { agentId, look, width, frame: 0, waits: false };
    this.#owner.changed(this.phoneId);
    look.ready();
    return this.#screen(this.#looking);
  }

  /** The page drew that picture: the next one may leave. */
  seen(frame: number): void {
    const looking = this.#looking;
    if (looking === null || !looking.waits || looking.frame !== frame) return;
    looking.waits = false;
    looking.look.ready();
  }

  /** The page was put away, or closed: nothing is drawn for it until it is back and asks. */
  shown(shown: boolean): void {
    this.#away = !shown;
    if (!shown) this.#leave();
  }

  #leave(): void {
    const looking = this.#looking;
    if (looking === null) return;
    this.#looking = null;
    looking.look.close();
    this.#owner.changed(this.phoneId);
  }

  take(tabId: string): PocketScreen {
    const looking = this.#at(tabId);
    this.#owner.browser.take(tabId, this.phoneId);
    this.#owner.changed(this.phoneId);
    return this.#screen(looking);
  }

  async give(tabId: string, signedIn: boolean): Promise<PocketScreen> {
    const looking = this.#at(tabId);
    await this.#owner.giveBack(this.phoneId, signedIn);
    this.#owner.changed(this.phoneId);
    return this.#screen(looking);
  }

  tap(tabId: string, x: number, y: number): Promise<PocketField | null> {
    this.#at(tabId);
    return this.#owner.browser.tap(this.phoneId, tabId, x, y);
  }

  scroll(tabId: string, x: number, y: number, dx: number, dy: number): Promise<void> {
    this.#at(tabId);
    return this.#owner.browser.scroll(this.phoneId, tabId, x, y, dx, dy);
  }

  type(tabId: string, remove: number, text: string): Promise<void> {
    this.#at(tabId);
    return this.#owner.browser.type(this.phoneId, tabId, remove, text);
  }

  key(tabId: string, key: PocketKey): Promise<PocketField | null> {
    this.#at(tabId);
    return this.#owner.browser.key(this.phoneId, tabId, key);
  }

  choose(tabId: string, index: number): Promise<void> {
    this.#at(tabId);
    return this.#owner.browser.choose(this.phoneId, tabId, index);
  }

  go(tabId: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    this.#at(tabId);
    return this.#owner.browser.go(this.phoneId, tabId, action);
  }

  open(tabId: string, url: string): Promise<void> {
    this.#at(tabId);
    return this.#owner.browser.open(this.phoneId, tabId, url);
  }

  /** Only the page on this phone's screen now, by the id it was told. */
  #at(tabId: string): Looking {
    const looking = this.#looking;
    return looking !== null && looking.look.page()?.tabId === tabId ? looking : none();
  }

  #screen({ agentId, look }: Looking): PocketScreen {
    return { agentId, page: look.page() };
  }
}

export class PhoneScreens {
  readonly #o: PhoneScreensOptions;
  readonly #pages = new Set<PhoneScreen>();
  readonly #leaving = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #phones = new Set<string>();
  #holding = false;

  constructor(options: PhoneScreensOptions) {
    this.#o = options;
  }

  /** Some phone has a page. */
  get holding(): boolean {
    return this.#holding;
  }

  get browser(): ScreensService {
    const browser = this.#o.browser();
    if (browser === undefined) throw new RpcError('browser.unavailable', 'There is no browser');
    return browser;
  }

  open(phoneId: string, line: ScreenLine): PhoneScreen {
    const page = new PhoneScreen(this, phoneId, line);
    this.#pages.add(page);
    return page;
  }

  /** Its socket closed. */
  closed(page: PhoneScreen): void {
    page.shown(false);
    this.#pages.delete(page);
  }

  /** A phone that has a page and looks at none gives it back, unless it is back within the minute. */
  changed(phoneId: string): void {
    const looks = [...this.#pages].some((page) => page.phoneId === phoneId && page.looks);
    const holds = (this.#o.browser()?.holds(phoneId) ?? 0) > 0;
    if (holds) this.#phones.add(phoneId);
    else this.#phones.delete(phoneId);
    if (this.#holding !== this.#phones.size > 0) {
      this.#holding = !this.#holding;
      this.#o.onHolding?.();
    }
    if (looks || !holds) {
      clearTimeout(this.#leaving.get(phoneId));
      this.#leaving.delete(phoneId);
      return;
    }
    if (this.#leaving.has(phoneId)) return;
    const timer = setTimeout(() => {
      this.#o.log.info('a phone that is gone gave its page back', { phone: phoneId });
      this.gone(phoneId);
    }, POCKET_SCREEN.awayMs);
    timer.unref();
    this.#leaving.set(phoneId, timer);
  }

  /** Every page it has goes back; one it was asked to sign in on, with whether it did. */
  async giveBack(phoneId: string, signedIn: boolean): Promise<void> {
    const browser = this.#o.browser();
    if (browser === undefined) return;
    try {
      for (const tabId of browser.signingIn(phoneId)) await this.#o.finishSignIn(tabId, signedIn);
    } finally {
      browser.giveAll(phoneId);
      this.changed(phoneId);
    }
  }

  /** It is no longer paired, or phones are no longer let in: what it had is the agent's again. */
  gone(phoneId?: string): void {
    const phones =
      phoneId !== undefined
        ? [phoneId]
        : [...new Set([...this.#leaving.keys(), ...[...this.#pages].map((page) => page.phoneId)])];
    for (const phone of phones) {
      clearTimeout(this.#leaving.get(phone));
      this.#leaving.delete(phone);
      // Nobody said whether they signed in: it counts as made, the careful way.
      void this.giveBack(phone, true).catch((error: unknown) => {
        this.#o.log.warn('a page was not given back as it should', { error: String(error) });
      });
    }
  }
}
