import type { BrowserTab, ProfileId, SiteResponse } from '../../shared/browser';
import type { PocketActed, PocketField, PocketKey, PocketPage } from '../../shared/pocket';
import type { PagePart } from '../../shared/watch-kinds';
import type { ToolCallContext } from '../tools/types';
import type { PartRead } from './watch-pages';

/**
 * Whether an agent's browser is signed in to the site of this page (a site
 * the person signed in to on that agent's computer). Asked by the browser
 * toolset: on such a site, sending, deleting, buying and account changes
 * always ask the person first.
 */
export type SignedInTest = (profile: ProfileId, url: string) => boolean;

/**
 * One tab of a Code thread's side panel that its agent may look at, as the side panel
 * (`dock`) lists it: a page of its browser, or its Device tab.
 */
export interface PanelPage {
  /** A page: the browser tab that draws it. A phone of the Device tab: `device`, `device-2`. */
  readonly tabId: string;
  readonly kind: 'page' | 'device';
  /** The tab the side panel shows now. */
  readonly shown: boolean;
  /** The Device tab's own state, as the panel keeps it. */
  readonly device?: PanelDevice;
}

/** A phone of a Device tab, as its side panel keeps it: the model, its page, its dev server. */
export interface PanelDevice {
  /** The tab in the panel's layout. */
  readonly dockTabId: string;
  /** The drawn phone (an id of `PHONES`). */
  readonly model: string;
  readonly orientation: 'portrait' | 'landscape';
  /** The web build's page (the device's own browser), once the tab opened one. */
  readonly pageTabId: string | null;
  /** The terminal the tab started the dev server in. */
  readonly sessionId: string | null;
  /** Another phone is drawn beside it: a turn turns both. */
  readonly two?: boolean;
}

/**
 * The device domain's side of the side panel's tools (`BrowserService.setPanelDevices`): what a
 * Device tab is, why it shows no app, and its turn. The web build's page is the browser's to read
 * and act on. Nothing here starts anything.
 */
export interface PanelDevices {
  /**
   * How much smaller than its own pixels the phone's page is drawn: a scripted press is placed
   * on the page as drawn.
   */
  shrink(pageTabId: string): number;
  /**
   * What the device is (`what`: the drawn phone, its size, its orientation) and the one line that
   * says why its page is not there (`state`: the dev server stopped, or starting).
   */
  now(device: PanelDevice): { readonly what: string; readonly state: string };
  /** Turns the drawn phone; what it did, in a line. */
  rotate(threadId: string, device: PanelDevice): string;
}

/** The tabs of a Code thread's side panel, in the panel's order; none for a thread never seen. */
export type PanelPages = (threadId: string) => readonly PanelPage[];

/**
 * How a page asked for before the app was closed was settled by the person: no call waits for it
 * any more, so the conversation that asked is told with a message.
 */
export interface LapsedPage {
  readonly tabId: string;
  readonly profile: ProfileId;
  readonly threadId: string;
  /** What the agent had asked. */
  readonly reason: string;
  readonly outcome: 'handedBack' | 'dismissed' | 'closed';
  /** The person's note with a page handed back. */
  readonly note: string | null;
}

/** A tab changed (`tab`) or closed (`tab: null`), as the interface hears it. */
export interface BrowserTabEvent {
  readonly tabId: string;
  readonly profile: ProfileId;
  readonly tab: BrowserTab | null;
}

/**
 * The browser as other host domains use it (`ctx.service('browser')`): the
 * agents domain reads whether an agent's browser is in use or waits for the
 * person, and closes (and clears) an agent's profile when it is deleted.
 */
export interface BrowserService {
  /** Pages open only inside the app (not in unit tests or scripts without it). */
  readonly available: boolean;
  /** The tabs of a profile, as the interface sees them (held, take-over request, agent). */
  tabs(profile: ProfileId): readonly BrowserTab[];
  /** Every tab change and close. Returns the remover. */
  subscribe(listener: (event: BrowserTabEvent) => void): () => void;
  /**
   * Hears how each page asked for before the app was closed was settled. Returns the remover.
   * Optional: test doubles leave it out.
   */
  onLapsedPage?(listener: (page: LapsedPage) => void): () => void;
  /** When that conversation asked for a page before the app was closed, while the ask stands. */
  lapsedPageOf?(threadId: string): number | null;
  /**
   * The conversation went on by another way: what it asked before the app was closed no longer
   * stands, unless the person holds the page now.
   */
  passLapsedPages?(threadId: string): void;
  /** Closes one tab; a tab that is gone already is not an error. */
  close(tabId: string): Promise<void>;
  /** Closes every tab of an agent's profile; with `clear`, erases its logins and site data too. */
  closeProfile(profile: ProfileId, options: { readonly clear: boolean }): Promise<void>;
  /** One tab as the interface sees it, `null` when it is not open. */
  tab(tabId: string): BrowserTab | null;
  /** Opens a page in an agent's browser already in the person's hands (a sign-in). */
  openHeld(profile: ProfileId, url: string): Promise<BrowserTab>;
  /** The person hands a page back (as from the page's own Hand back). */
  handBack(tabId: string): void;
  /** One GET in an agent's profile, with its own sign-ins; nothing drawn (`engine.fetchIn`). */
  fetchIn(profile: ProfileId, url: string): Promise<SiteResponse>;
  /** Erases one site's sign-in from an agent's profile (`engine.clearSite`). */
  clearSite(
    profile: ProfileId,
    origins: readonly string[],
    domains: readonly string[],
  ): Promise<void>;
  /** Tells the toolset which pages are on a signed-in site. Returns the remover. */
  setSignedIn(test: SignedInTest): () => void;
  /**
   * Tells the side panel's toolset what each Code thread's panel holds (the dock domain).
   * Optional: test doubles leave it out. Returns the remover.
   */
  setPanelPages?(pages: PanelPages): () => void;
  /**
   * Tells the side panel's toolset what a Device tab is and how it turns (the device domain).
   * Optional: test doubles leave it out. Returns the remover.
   */
  setPanelDevices?(devices: PanelDevices): () => void;
  /**
   * Keeps "Always allow" for a site in a profile (an approval answered after
   * its call returned). Optional: test doubles leave it out.
   */
  allowSite?(profile: ProfileId, origin: string): Promise<void>;
  /**
   * A purchase allowed after its call returned: its one final action may go on that site in
   * that conversation, once, for a short time. Optional: test doubles leave it out.
   */
  allowSpend?(profile: ProfileId, threadId: string, origin: string): void;
  /** The person stopped an agent: the sites they allowed for its conversations ask again. */
  forgetAllowed?(profile: ProfileId): void;
  /**
   * The part of the page an agent names for a watch (a reference from read or
   * find, or the words it shows; `null`: the whole page), on that conversation's
   * current page or `tabId`.
   * Optional: test doubles leave the page watches out.
   */
  partOf?(call: BrowserCall, what: string | null, tabId: string | null): Promise<PartFound>;
  /**
   * One debugger command on a page of the Device tab's own browser (its
   * emulation of a phone). The caller makes sure the page is one of them.
   * Optional: test doubles leave it out.
   */
  cdp?(
    tabId: string,
    method: string,
    params: Readonly<Record<string, unknown>> | null,
  ): Promise<unknown>;
  /** The pages watches keep (`watch-pages.ts`). */
  readonly watchPages?: WatchPagesService;
  /** Agents' pages looked at and used from a paired phone (`screens.ts`). */
  readonly screens?: ScreensService;
}

/** One picture of a page, as the browser made it. */
export interface ScreenPicture {
  readonly tabId: string;
  /** What it shows, in the page's own pixels. */
  readonly width: number;
  readonly height: number;
  readonly jpeg: Uint8Array;
}

export interface LookOptions {
  readonly profile: ProfileId;
  /** The phone: a page in its hands is the one it is shown. */
  readonly by: string;
  /** Of the pictures, in the phone's own pixels. */
  readonly width: number;
  /** Comes once for each `ready`, when there is something new to show. */
  readonly onFrame: (picture: ScreenPicture) => void;
  /** Something of `page()` is another. */
  readonly onPage: () => void;
  readonly onActed: (acted: PocketActed) => void;
}

export interface ScreenLook {
  /** The page in front; null: none is open. */
  page(): PocketPage | null;
  resize(width: number): void;
  /** Another picture may come. */
  ready(): void;
  close(): void;
}

/**
 * Only the pages of agents' own browsers, never a watch's. `by` is who acts, and every act is
 * refused (`pocket.not_held`) unless that page is in its hands at that moment.
 */
export interface ScreensService {
  look(options: LookOptions): ScreenLook;
  /** Refused (`pocket.taken`) while the person at the computer, or another phone, has it. */
  take(tabId: string, by: string): void;
  /** Every page it has goes back to its agent. */
  giveAll(by: string): void;
  /** How many pages it has. */
  holds(by: string): number;
  /** Those of them it was asked to sign in on. */
  signingIn(by: string): readonly string[];
  tap(by: string, tabId: string, x: number, y: number): Promise<PocketField | null>;
  scroll(by: string, tabId: string, x: number, y: number, dx: number, dy: number): Promise<void>;
  type(by: string, tabId: string, remove: number, text: string): Promise<void>;
  key(by: string, tabId: string, key: PocketKey): Promise<PocketField | null>;
  choose(by: string, tabId: string, index: number): Promise<void>;
  go(by: string, tabId: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void>;
  open(by: string, tabId: string, url: string): Promise<void>;
}

/**
 * A tool call of another toolset, with the browser's options of the same
 * conversation: what the browser needs to act for that agent.
 */
export interface BrowserCall {
  readonly context: ToolCallContext<unknown>;
  /** The `browser` options the conversation was granted. */
  readonly options: unknown;
}

/** The part an agent named, as a watch keeps it, with where it is and what it shows now. */
export interface PartFound {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly part: PagePart;
  readonly text: string;
}

export interface WatchPagesService {
  readonly available: boolean;
  open(profile: ProfileId, url: string, signal: AbortSignal): Promise<string>;
  has(tabId: string): boolean;
  read(
    tabId: string,
    part: PagePart,
    loadFirst: string | null,
    signal: AbortSignal,
  ): Promise<PartRead>;
  close(tabId: string): Promise<void>;
  /** Every watch page left from before (a host that restarted). */
  leftovers(): string[];
}
