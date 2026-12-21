import type { BrowserTab, ProfileId, SiteResponse } from '../../shared/browser';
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
  /** A page: the browser tab that draws it. The Device tab: `device` (`device-2` for a second). */
  readonly tabId: string;
  readonly kind: 'page' | 'device';
  /** The tab the side panel shows now. */
  readonly shown: boolean;
  /** The Device tab's own state, as the panel keeps it. */
  readonly device?: PanelDevice;
}

/** A Device tab, as its side panel keeps it: what it shows, and what it started. */
export interface PanelDevice {
  /** The tab in the panel's layout. */
  readonly dockTabId: string;
  /** `web`: the project's web build on a drawn phone; `android`: an Android device. */
  readonly source: 'web' | 'android';
  /** The drawn phone of the web build (an id of `PHONES`). */
  readonly model: string;
  readonly orientation: 'portrait' | 'landscape';
  /** The web build's page (the device's own browser), once the tab opened one. */
  readonly pageTabId: string | null;
  /** The Android device shown, and the emulator the tab is starting. */
  readonly serial: string | null;
  readonly want: string | null;
  /** The terminal the tab started the dev server in. */
  readonly sessionId: string | null;
}

/** What an agent does on an Android device: the side panel's acts, in the device's words. */
export type DeviceAct =
  | {
      readonly kind: 'press';
      readonly ref: string | null;
      /** A point of the device's picture (`screenshot`), in its pixels. */
      readonly x: number | null;
      readonly y: number | null;
    }
  | { readonly kind: 'type'; readonly text: string; readonly ref: string | null }
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'scroll'; readonly direction: 'up' | 'down' | 'left' | 'right' }
  | { readonly kind: 'rotate' };

/**
 * The device domain's side of the side panel's tools (`BrowserService.setPanelDevices`): what a
 * Device tab is, its screen in words and in a picture, and its acts. The web build's page is the
 * browser's to read and act on; an Android device is this one's. Nothing here starts anything.
 */
export interface PanelDevices {
  /**
   * How much smaller than its own pixels the phone's page (a web build) is drawn: a scripted
   * press is placed on the page as drawn.
   */
  shrink(pageTabId: string): number;
  /**
   * What the device is (`what`: its source, model, size, orientation) and, when it cannot be
   * looked at now, the one line that says its state (stopped, starting, bundling).
   */
  now(device: PanelDevice): Promise<{ readonly what: string; readonly state: string | null }>;
  /** An Android screen in words: its texts and controls with references (`d3`). */
  read(
    threadId: string,
    id: string,
    device: PanelDevice,
    query: string | null,
    agent: string,
  ): Promise<string>;
  /** A picture of an Android screen (PNG, base64), with its size and its words. */
  picture(
    threadId: string,
    id: string,
    device: PanelDevice,
    agent: string,
  ): Promise<{ readonly text: string; readonly png: string }>;
  /** One act on the device; what it did, in a line. */
  act(
    threadId: string,
    id: string,
    device: PanelDevice,
    act: DeviceAct,
    agent: string,
  ): Promise<string>;
  /**
   * Before the person is asked about a press by reference on an Android device: the line that
   * refuses it when something else lies over that control, or `null` (ask as usual). A refusal
   * said here holds: the next press of that reference in that thread is refused with it, so a
   * call let through without asking can never press.
   */
  screenPress?(
    threadId: string,
    id: string,
    device: PanelDevice,
    ref: string,
  ): Promise<string | null>;
}

/** The tabs of a Code thread's side panel, in the panel's order; none for a thread never seen. */
export type PanelPages = (threadId: string) => readonly PanelPage[];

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
   * Tells the side panel's toolset how to look at and act on a Device tab (the device domain).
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
