/**
 * The browser: embedded web pages a person can use and an agent can drive
 * through the tool hub ("the agent's computer").
 *
 * Three channels meet here:
 *  - renderer ↔ host, the `browser` RPC domain ({@link BrowserDomain}): tabs,
 *    take over and hand back, site rules, memory;
 *  - host ↔ main, the engine ({@link BrowserEngineContract}): the views and
 *    their sessions live in main; the host drives them through it;
 *  - renderer ↔ main, the views port ({@link ViewsToMain}, {@link MainToViews}):
 *    where a view sits on screen, still images, live preview frames.
 *
 * Payloads are plain JSON; optional values are `null`; times are epoch ms.
 */

import type { LayerAct, LayerModel } from './layer';
import { flag, integer } from './setting';

// ------------------------------------------------------------------ profiles

/**
 * Whose browser: the person's own (the Code side panel), the phone of the
 * Device tab (an app's web build, told it is on a phone), or one per agent so
 * each agent keeps its own logins. Each profile is its own storage partition.
 */
export type ProfileId = 'person' | 'device' | `agent:${string}`;

export const PERSON_PROFILE: ProfileId = 'person';
export const DEVICE_PROFILE: ProfileId = 'device';

/**
 * What the browser toolset answers to typing into a password or a one-time-code
 * field: a sign-in is the person's, made by them in their own hands. The
 * conversation draws a call that came back with it as the refusal it is.
 */
export const NO_CREDENTIALS =
  'Passwords and sign-in codes are typed only by the person. Do not try any credentials: call ask_person with signIn true, and they will sign in on this page themselves.';

const AGENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function agentProfile(agentId: string): ProfileId {
  if (!AGENT_ID.test(agentId)) throw new Error('Invalid agent id');
  return `agent:${agentId}`;
}

export function parseProfile(value: unknown): ProfileId | null {
  if (value === 'person') return 'person';
  if (value === 'device') return 'device';
  if (typeof value !== 'string' || !value.startsWith('agent:')) return null;
  return AGENT_ID.test(value.slice(6)) ? (value as ProfileId) : null;
}

/** The persistent storage partition of a profile. */
export function partitionOf(profile: ProfileId): string {
  if (profile === 'person') return 'persist:browser-person';
  if (profile === 'device') return 'persist:browser-device';
  return `persist:agent-${profile.slice(6)}`;
}

/** How much an agent may do without asking. `free` asks nothing and is marked unrestricted. */
export const POLICY_MODES = ['ask', 'guided', 'free'] as const;
export type PolicyMode = (typeof POLICY_MODES)[number];

export type SiteRuleKind = 'allow' | 'deny';

export interface SiteRule {
  readonly profile: ProfileId;
  /** `https://example.com` */
  readonly origin: string;
  readonly rule: SiteRuleKind;
  readonly createdAt: number;
}

// ---------------------------------------------------------------------- tabs

export interface LoadError {
  /** Chromium's network error code, negative. */
  readonly code: number;
  /** Chromium's own name for it: `ERR_NAME_NOT_RESOLVED`. */
  readonly description: string;
  readonly url: string;
}

export interface FindResult {
  readonly text: string;
  readonly matches: number;
  /** 1-based index of the highlighted match; 0 when there is none. */
  readonly active: number;
}

/** A tab as the engine in main knows it. */
export interface EngineTab {
  readonly id: string;
  readonly profile: ProfileId;
  readonly url: string;
  readonly title: string;
  /** A small `data:` image, or `null`. */
  readonly favicon: string | null;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly zoom: number;
  /** The page's process died; reloading brings it back. */
  readonly crashed: boolean;
  /** Unloaded to save memory; it comes back on demand with its history. */
  readonly asleep: boolean;
  readonly error: LoadError | null;
  readonly find: FindResult | null;
  /** The tab that opened this one (a link or `window.open`). */
  readonly openerId: string | null;
  /** `watch`: a page a watch keeps for itself, never shown as one of the agent's pages. */
  readonly openedBy: 'person' | 'agent' | 'page' | 'watch';
  readonly createdAt: number;
}

/** What an agent is doing with a tab right now. */
export interface TabAgent {
  readonly sessionKey: string;
  /** The thread's title or the agent's name. */
  readonly label: string;
  /** The current action in a few words, while one runs. */
  readonly action: string | null;
  /** The grant asks nothing (`free` mode). */
  readonly unrestricted: boolean;
}

/** A tab as the interface sees it. */
export interface BrowserTab extends EngineTab {
  /** The person holds the page: agent actions on it wait. */
  readonly held: boolean;
  /** They hold it from their phone: here it is watched, and taken from there by taking it over. */
  readonly onPhone?: true;
  /** An agent asked the person to take over, and why. */
  readonly request: {
    readonly reason: string;
    readonly at: number;
    /**
     * It was asked before the app was closed: the page and the ask came back, the agent's turn
     * did not. Handed back, the agent goes on with a new message.
     */
    readonly lapsed?: true;
  } | null;
  /**
   * The person was asked to sign in on this page, and has not handed it back
   * yet: they sign in themselves, before or after taking it over.
   */
  readonly signIn?: boolean;
  /** Set while an agent acts on the tab (and briefly after). */
  readonly agent: TabAgent | null;
  /**
   * An agent's page in front: the one its agent used last (acted on, or opened), kept across a
   * quit. Absent on every other page.
   */
  readonly front?: boolean;
}

/** One page of a tab's history, as it is kept across a quit: its address and its title. */
export interface KeptEntry {
  readonly url: string;
  readonly title: string;
}

/**
 * A tab of an agent's browser as it is kept across a quit (`src/host/browser/kept-tabs.ts`):
 * where it is, its back and forward, and its place among the others. Never the page's own state
 * (what was typed in it): only addresses and titles.
 */
export interface KeptTab {
  readonly id: string;
  readonly profile: ProfileId;
  readonly openedBy: 'person' | 'agent' | 'page';
  readonly openerId: string | null;
  /** Its place among the profile's tabs: they are shown oldest first. */
  readonly createdAt: number;
  readonly title: string;
  readonly favicon: string | null;
  /** Its history, oldest first, and the page of it shown (`index`). */
  readonly entries: readonly KeptEntry[];
  readonly index: number;
  /** The page its browser shows in front (`BrowserTab.front`). */
  readonly front: boolean;
}

export interface TabMemory {
  readonly tabId: string;
  readonly profile: ProfileId;
  /** `null` when the tab is asleep or its process is not known yet. */
  readonly pid: number | null;
  readonly workingSetMB: number | null;
  readonly cpuPercent: number | null;
  readonly asleep: boolean;
}

export interface DownloadEvent {
  readonly profile: ProfileId;
  readonly tabId: string | null;
  /** File name only. */
  readonly file: string;
  readonly state: 'started' | 'completed' | 'cancelled' | 'interrupted';
  readonly bytes: number;
}

export type HistoryAction = 'back' | 'forward' | 'reload' | 'reloadHard' | 'stop';

// ----------------------------------------------------------- renderer ↔ host

export interface BrowserDomain {
  methods: {
    tabs: { params: { readonly profile: ProfileId | null }; result: readonly BrowserTab[] };
    tab: { params: { readonly tabId: string }; result: BrowserTab | null };
    /** `url: null` opens an empty tab. A bare host (`example.com`, `localhost:3000`) is accepted. */
    open: {
      params: {
        readonly profile: ProfileId;
        readonly url: string | null;
      };
      result: BrowserTab;
    };
    close: { params: { readonly tabId: string }; result: void };
    navigate: { params: { readonly tabId: string; readonly url: string }; result: void };
    go: { params: { readonly tabId: string; readonly action: HistoryAction }; result: void };
    zoom: {
      params: { readonly tabId: string; readonly level: 'in' | 'out' | 'reset' };
      result: number;
    };
    find: {
      params: {
        readonly tabId: string;
        readonly text: string;
        readonly forward: boolean;
        /** Moves to the next match of the same text instead of starting over. */
        readonly next: boolean;
      };
      result: void;
    };
    stopFind: { params: { readonly tabId: string }; result: void };
    /** Opens the developer tools for the tab, in their own window. */
    devtools: { params: { readonly tabId: string }; result: void };
    /** The person takes the page: agent actions on it wait until they hand it back. */
    takeOver: { params: { readonly tabId: string }; result: BrowserTab };
    /** Gives the page back to the agent, with an optional note it will read. */
    handBack: {
      params: { readonly tabId: string; readonly note: string | null };
      result: BrowserTab;
    };
    /** Declines an agent's request to take over. */
    dismissRequest: { params: { readonly tabId: string }; result: BrowserTab };
    siteRules: { params: { readonly profile: ProfileId }; result: readonly SiteRule[] };
    setSiteRule: {
      params: {
        readonly profile: ProfileId;
        readonly origin: string;
        readonly rule: SiteRuleKind | null;
      };
      result: readonly SiteRule[];
    };
    /** Memory and CPU per tab, measured now. */
    memory: { params: undefined; result: readonly TabMemory[] };
    /**
     * Closes every page of an agent's browser and erases what it stored
     * (logins, site data, cache). Refused for the person's own browser.
     */
    clearProfile: { params: { readonly profile: ProfileId }; result: void };
  };
  events: {
    tabChanged: BrowserTab;
    tabClosed: { readonly tabId: string; readonly profile: ProfileId };
    download: DownloadEvent;
    /** A profile's site rules changed (a card's "Always allow", Settings, Details). */
    siteRulesChanged: { readonly profile: ProfileId };
  };
}

// --------------------------------------------------------------- host ↔ main

/** Where an agent acted, for the live preview's cursor and highlight. */
export interface PreviewAction {
  readonly kind: 'move' | 'click' | 'type' | 'key' | 'scroll' | 'drag' | 'navigate' | 'read';
  /** Viewport CSS pixels of the page; `null` when the action has no point. */
  readonly x: number | null;
  readonly y: number | null;
  /** The element acted on, in viewport CSS pixels. */
  readonly box: Rect | null;
  /** The action in a few words: `Click “Sign in”`. */
  readonly label: string;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What one GET in an agent's profile answered (`engine.fetchIn`). */
export interface SiteResponse {
  readonly status: number;
  /** The address after redirects. */
  readonly url: string;
  readonly contentType: string | null;
  /** The body as text, at most `SITE_BODY_LIMIT` characters. */
  readonly body: string;
}

export const SITE_BODY_LIMIT = 256 * 1024;

/** The engine in main, as the host's browser domain drives it. Internal. */
export type BrowserEngineContract = {
  engine: {
    methods: {
      tabs: { params: undefined; result: readonly EngineTab[] };
      open: {
        params: {
          readonly profile: ProfileId;
          readonly url: string | null;
          readonly openedBy: 'person' | 'agent' | 'watch';
          readonly openerId: string | null;
        };
        result: EngineTab;
      };
      close: { params: { readonly tabId: string }; result: void };
      /** Starts loading; does not wait for the page. */
      navigate: { params: { readonly tabId: string; readonly url: string }; result: void };
      go: { params: { readonly tabId: string; readonly action: HistoryAction }; result: void };
      zoom: { params: { readonly tabId: string; readonly factor: number }; result: number };
      find: {
        params: {
          readonly tabId: string;
          readonly text: string;
          readonly forward: boolean;
          readonly next: boolean;
        };
        result: void;
      };
      stopFind: { params: { readonly tabId: string }; result: void };
      devtools: { params: { readonly tabId: string }; result: void };
      /** Brings an asleep tab back. */
      wake: { params: { readonly tabId: string }; result: EngineTab };
      /**
       * What is kept of these tabs across a quit (`front` is the host's to say: always false
       * here). Only an agent's tabs; a tab with no web address is left out.
       */
      kept: { params: { readonly tabIds: readonly string[] }; result: readonly KeptTab[] };
      /**
       * Brings back the tabs kept from before a quit, asleep: nothing loads until a tab is shown
       * or used. A tab whose id is open already, or that the engine refuses, is left out.
       */
      restore: { params: { readonly tabs: readonly KeptTab[] }; result: readonly EngineTab[] };
      /** One protocol command on the tab's in-process debugger. */
      cdp: {
        params: {
          readonly tabId: string;
          readonly method: string;
          readonly params: Readonly<Record<string, unknown>> | null;
          readonly sessionId: string | null;
        };
        result: unknown;
      };
      /**
       * An agent starts or stops acting on the tab: while active, an unseen tab
       * runs at full speed instead of being throttled.
       */
      drive: { params: { readonly tabId: string; readonly active: boolean }; result: void };
      /** Shows an agent's action on the previews watching the tab. */
      action: {
        params: { readonly tabId: string; readonly action: PreviewAction };
        result: void;
      };
      metrics: { params: undefined; result: readonly TabMemory[] };
      /**
       * Closes every tab of an agent's profile and erases what it stored
       * (cookies and logins, site storage, cache). Refused for the person's profile.
       */
      clearProfile: { params: { readonly profile: ProfileId }; result: void };
      /**
       * Erases one site's sign-in from an agent's profile: the cookies of these
       * domains (and their subdomains) and the storage of these origins, nothing
       * else and no other profile. Refused for the person's profile.
       */
      clearSite: {
        params: {
          readonly profile: ProfileId;
          readonly origins: readonly string[];
          readonly domains: readonly string[];
        };
        result: { readonly cookies: number };
      };
      /**
       * One GET in an agent's profile, with that profile's own sign-ins, through
       * its own network stack: nothing is drawn. Only an agent's profile, an
       * https address (or this computer's own), a bounded body. The body is the
       * site's own and never logged.
       */
      fetchIn: {
        params: { readonly profile: ProfileId; readonly url: string };
        result: SiteResponse;
      };
      /**
       * A paired phone looks at an agent's tab: `screenFrame` comes, one for each
       * `screenReady`, when there is something new to show. `lookId` is the host's.
       */
      screenLook: {
        params: { readonly lookId: string; readonly tabId: string; readonly width: number };
        result: void;
      };
      screenReady: { params: { readonly lookId: string }; result: void };
      screenLeave: { params: { readonly lookId: string }; result: void };
      /**
       * A tab is in a phone's hands, or no longer. While it is, nothing it does reaches the
       * computer itself: it downloads nothing, asks for no file, and goes to no address of this
       * computer it was not at already. What it opens is in the same hands.
       */
      screenHold: { params: { readonly tabId: string; readonly on: boolean }; result: void };
      /** Navigation rules main enforces for a profile's pages. */
      rules: {
        params: {
          readonly profile: ProfileId;
          /** Origins the person allowed: reachable even on a private network. */
          readonly allowOrigins: readonly string[];
          readonly denyOrigins: readonly string[];
        };
        result: void;
      };
    };
    events: {
      tab: EngineTab;
      closed: { readonly tabId: string; readonly profile: ProfileId };
      /** A protocol event of a tab whose debugger the host enabled. */
      cdp: {
        readonly tabId: string;
        readonly method: string;
        readonly params: unknown;
        readonly sessionId: string | null;
      };
      /** The debugger let go (the developer tools opened, the page crashed). */
      detached: { readonly tabId: string; readonly reason: string };
      download: DownloadEvent;
      /** A picture of the tab a phone looks at: a JPEG, base64, and what it shows (CSS pixels). */
      screenFrame: {
        readonly lookId: string;
        readonly tabId: string;
        readonly data: string;
        readonly width: number;
        readonly height: number;
      };
      /** An agent's act on a tab a phone looks at, in the page's on-screen pixels. */
      screenActed: { readonly tabId: string; readonly action: PreviewAction };
    };
  };
};

// ----------------------------------------------------------- renderer ↔ main

/** Messages the renderer sends main on the views port. */
export type ViewsToMain =
  /** Where a tab's view sits: window CSS pixels; `rect: null` takes it off screen. */
  | {
      readonly type: 'place';
      readonly tabId: string;
      readonly rect: Rect | null;
      /** Something of the app's own (a menu, a dialog) is over it: show a still image. */
      readonly covered: boolean;
      /**
       * The person watches and does not act: their mouse and keys do not reach
       * the page (an agent drives it). Absent means they act on it.
       */
      readonly readOnly?: boolean;
      /**
       * With `rect: null`: an agent's page goes back to the size the agent
       * works at. Absent, it keeps the size it was last shown at.
       */
      readonly rest?: boolean;
      /**
       * Of the rect's height, how much at its foot is not drawn: something of
       * the app floats there (the large view's exchange). The page keeps the
       * whole rect's size, so nothing in it moves or reflows. Absent, none.
       */
      readonly foot?: number;
      /** The page's corners are rounded by this much (a phone's screen). Absent, square. */
      readonly radius?: number;
      /**
       * The window's own shortcuts that work from inside the page, as the settings write them:
       * they are taken from it, the window has the keyboard back and hears `pressed`. Absent, none.
       */
      readonly keys?: readonly string[];
    }
  /** The still image is painted: main may hide the live view. */
  | { readonly type: 'stillShown'; readonly tabId: string; readonly token: number }
  /** The keyboard goes to the page (the person takes it over to sign in there). */
  | { readonly type: 'focus'; readonly tabId: string }
  /**
   * The person asked for what the page loads now (its address, its tab, its own
   * buttons, a link they pressed): it takes the keyboard as the load commits, as
   * a page they open does. A load without this word leaves the keyboard where it
   * is (`src/main/browser/load-keys.ts`).
   */
  | { readonly type: 'asked'; readonly tabId: string }
  /** Starts or resizes a live preview of a tab, or of the tab an agent drives. */
  | {
      readonly type: 'preview';
      readonly previewId: string;
      readonly profile: ProfileId;
      readonly tabId: string | null;
      /** Device pixels the preview has room for. */
      readonly width: number;
      readonly height: number;
    }
  | { readonly type: 'previewStop'; readonly previewId: string }
  /**
   * A card shows a page's thumbnail while it is on screen: main sends the last
   * picture of the page at once, then a new one only after the page changed,
   * at a low rate. Sent again when the card's size changes.
   */
  | {
      readonly type: 'thumb';
      readonly thumbId: string;
      readonly tabId: string;
      /** Device pixels the thumbnail has room for. */
      readonly width: number;
      readonly height: number;
    }
  | { readonly type: 'thumbStop'; readonly thumbId: string }
  /**
   * The conversation layer over an agent's page (`shared/layer.ts`): drawn by
   * main over the page of `tabId`; `tabId: null` takes it away.
   */
  | { readonly type: 'layer'; readonly tabId: string | null; readonly model: LayerModel | null }
  /**
   * The pointer of a Code thread's agent over a page of the side panel, while it works on it:
   * the same layer as over an agent's page, with no conversation. `model: null` takes it
   * away from `tabId` (and only from it).
   */
  | { readonly type: 'sideLayer'; readonly tabId: string; readonly model: LayerModel | null };

/** Messages main sends the renderer on the views port. */
export type MainToViews =
  /** A still image of a covered view (`dataUrl`), or `null` once the live view is back. */
  | {
      readonly type: 'still';
      readonly tabId: string;
      readonly token: number;
      readonly dataUrl: string | null;
    }
  /** Which tab a preview shows now; `null` when the profile has none. */
  | { readonly type: 'previewTab'; readonly previewId: string; readonly tabId: string | null }
  /** One JPEG frame, base64, with the page viewport it shows (CSS pixels). */
  | {
      readonly type: 'frame';
      readonly previewId: string;
      readonly tabId: string;
      readonly data: string;
      readonly viewportWidth: number;
      readonly viewportHeight: number;
    }
  | { readonly type: 'action'; readonly previewId: string; readonly action: PreviewAction }
  /** The keyboard went into a page on screen (the person pressed in it): the window hears nothing else of it. */
  | { readonly type: 'focused'; readonly tabId: string }
  /** One of the window's own shortcuts (`place.keys`) was pressed in a page on screen. */
  | { readonly type: 'pressed'; readonly tabId: string; readonly binding: string }
  /** The person folded the conversation layer, or moved it: the renderer keeps the choice. */
  | { readonly type: 'layerAct'; readonly act: Extract<LayerAct, { type: 'fold' | 'side' }> }
  /** A page's thumbnail: one PNG, base64, no larger than the card asked for. */
  | {
      readonly type: 'thumbShot';
      readonly thumbId: string;
      readonly tabId: string;
      readonly data: string;
      readonly width: number;
      readonly height: number;
      /** The picture's pixels per on-screen pixel of the page: where the agent's pointer goes. */
      readonly scale: number;
    }
  /**
   * An agent's act on the page a card shows, in the page's on-screen pixels: the card's
   * pointer goes there. `replay`: its latest act, for a card that came on screen late.
   */
  | {
      readonly type: 'thumbAct';
      readonly thumbId: string;
      readonly tabId: string;
      readonly action: PreviewAction & { readonly replay?: boolean };
    };

// ------------------------------------------------------------------ settings

export const browserSettings = {
  /** Minutes an unseen tab stays loaded before it sleeps; 0 keeps every tab loaded. */
  sleepAfterMinutes: integer(15, { min: 0, max: 1440 }),
  /**
   * A Code thread's agent sees the pages of that thread's side panel: it looks without
   * asking, and the thread's access mode asks before it acts on them (the `panel` toolset).
   */
  codeLook: flag(true),
};

// -------------------------------------------------------------------- helpers

/** Where a host name points, judged without a lookup. */
export type AddressKind = 'loopback' | 'private' | 'public' | 'name';

/** Classifies a URL host (`example.com`, `10.0.0.2`, `[::1]`). */
export function addressKind(host: string): AddressKind {
  const h = host.toLowerCase().replace(/^\[|\]$|\.$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return 'loopback';
  const v4 = ipv4(h);
  if (v4 !== null) return ipv4Kind(v4);
  if (h.includes(':')) return ipv6Kind(h);
  return 'name';
}

function ipv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return numbers.every((n) => n >= 0 && n <= 255) ? numbers : null;
}

function ipv4Kind([a = 0, b = 0]: number[]): AddressKind {
  if (a === 127) return 'loopback';
  if (a === 10 || a === 0) return 'private';
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 169 && b === 254) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'private';
  return 'public';
}

function ipv6Kind(h: string): AddressKind {
  if (h === '::1') return 'loopback';
  if (h === '::') return 'private';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h)?.[1];
  if (mapped !== undefined) {
    const v4 = ipv4(mapped);
    return v4 === null ? 'private' : ipv4Kind(v4);
  }
  // The same as an address is written once it was read as part of a URL: `::ffff:7f00:1`.
  const pair = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (pair !== null) {
    const [high, low] = [Number.parseInt(pair[1] ?? '', 16), Number.parseInt(pair[2] ?? '', 16)];
    return ipv4Kind([high >> 8, high & 255, low >> 8, low & 255]);
  }
  if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return 'private';
  return 'public';
}

/** `scheme://host[:port]` of an http(s) URL, or `null`. */
export function webOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Turns what a person (or an agent) typed into a web address: `example.com` →
 * `https://example.com/`, `localhost:3000` → `http://localhost:3000/`. Returns
 * `null` for anything that is not a web address (other schemes included).
 */
export function normalizeAddress(input: string): string | null {
  const text = input.trim();
  if (text === '' || /\s/.test(text)) return text === 'about:blank' ? text : null;
  if (text === 'about:blank') return text;
  const hostPort = /^([a-z0-9.-]+|\[[0-9a-f:.]+\]):\d{1,5}(\/.*)?$/i;
  if (/^https?:\/\//i.test(text)) return parseWeb(text);
  if (hostPort.test(text)) return parseWeb(`http://${text}`);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  const host = text.split(/[/?#]/, 1)[0] ?? '';
  const kind = addressKind(host);
  if (kind === 'loopback' || kind === 'private') return parseWeb(`http://${text}`);
  if (host.includes('.')) return parseWeb(`https://${text}`);
  return null;
}

function parseWeb(text: string): string | null {
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * A site as the person names it, everywhere it is shown (a card, a step, a
 * rule): its host, without the scheme, `www.`, the port or the page. A local
 * or numeric address keeps its port, where it is what tells two sites apart.
 * The full address is for where the page itself matters.
 */
export function siteName(address: string): string {
  const text = address.trim();
  if (text === '') return text;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    return text;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === '' || /\s/.test(text)) return text;
  return addressKind(host) === 'name' || url.port === '' ? host : `${host}:${url.port}`;
}
