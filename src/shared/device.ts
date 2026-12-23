import type { ExpoProject } from './expo';

/**
 * The Device tab of the Code section's side panel: an app shown inside a drawn
 * phone. The phone is a device, not a viewport: the page is TOLD which device
 * it is on (size, pixel ratio, touch, user agent, safe-area insets, light or
 * dark) through the browser engine's own emulation, and the system's own
 * pieces (status bar, island or cut-out, home indicator) are drawn over it the
 * way the phone's system draws them. An inset is never faked on the app's
 * behalf: an app that ignores its safe areas looks as broken here as on the
 * phone.
 *
 * Everything about a phone's geometry comes from ONE place, `frameOf()`: the
 * drawn bezel, the native page's box, the emulation and the system's pieces
 * all read it.
 *
 * The app is the web build of an Expo project, and only that: the person picks
 * which phone is drawn around it (an iPhone or an Android phone), and the page
 * is told the same numbers the phone is drawn from.
 */

export type DevicePlatform = 'ios' | 'android';
export type Orientation = 'portrait' | 'landscape';
export type Appearance = 'light' | 'dark';

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One phone of the catalogue, held upright. Lengths in the app's CSS pixels (points, dp). */
export interface PhoneModel {
  readonly id: string;
  readonly platform: DevicePlatform;
  /** The maker's own name for it; never translated. */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Device pixels per CSS pixel. */
  readonly dpr: number;
  /** The screen's corner radius. */
  readonly radius: number;
  /** The black border around the glass, drawn (it scales with the phone). */
  readonly bezel: number;
  /** The hole in the glass: a pill (island), a notch hanging from the edge, or a round punch. */
  readonly cutout: 'island' | 'notch' | 'punch';
  readonly cutoutWidth: number;
  readonly cutoutHeight: number;
  /** How far the cutout sits below the top edge. */
  readonly cutoutTop: number;
  /** The insets the system hands the app, upright. */
  readonly safeTop: number;
  readonly safeBottom: number;
  /** Turned on its side (iOS): the system's own insets, published per body. */
  readonly landscape?: { readonly top: number; readonly side: number; readonly bottom: number };
}

/**
 * A short list of current phones, two families. The numbers are the owner's
 * earlier device data (he gathered them per model): iPhone sizes, insets,
 * radii and island rectangles as the platform's simulator reports them;
 * the 18 Pro pair's landscape insets are the 17 Pro pair's (same screen and
 * upright insets; not published separately when gathered). Pixel sizes,
 * densities and insets are the maker's own device profiles. The 17e's
 * landscape sides are those of the earlier notched body it shares (47),
 * not measured on the device. Bezels are drawn, not measured.
 */
export const PHONES: readonly PhoneModel[] = [
  {
    id: 'iphone-18-pro',
    platform: 'ios',
    name: 'iPhone 18 Pro',
    width: 402,
    height: 874,
    dpr: 3,
    radius: 62,
    bezel: 10,
    cutout: 'island',
    cutoutWidth: 94.67,
    cutoutHeight: 36.67,
    cutoutTop: 14,
    safeTop: 62,
    safeBottom: 34,
    landscape: { top: 20, side: 62, bottom: 20 },
  },
  {
    id: 'iphone-18-pro-max',
    platform: 'ios',
    name: 'iPhone 18 Pro Max',
    width: 440,
    height: 956,
    dpr: 3,
    radius: 62,
    bezel: 11,
    cutout: 'island',
    cutoutWidth: 94.67,
    cutoutHeight: 36.67,
    cutoutTop: 14,
    safeTop: 62,
    safeBottom: 34,
    landscape: { top: 20, side: 62, bottom: 20 },
  },
  {
    id: 'iphone-air',
    platform: 'ios',
    name: 'iPhone Air',
    width: 420,
    height: 912,
    dpr: 3,
    radius: 62,
    bezel: 10,
    cutout: 'island',
    cutoutWidth: 125.33,
    cutoutHeight: 36.67,
    cutoutTop: 20,
    safeTop: 68,
    safeBottom: 34,
    landscape: { top: 20, side: 68, bottom: 29 },
  },
  {
    id: 'iphone-17e',
    platform: 'ios',
    name: 'iPhone 17e',
    width: 390,
    height: 844,
    dpr: 3,
    radius: 47.33,
    bezel: 12,
    cutout: 'notch',
    cutoutWidth: 169,
    cutoutHeight: 36,
    cutoutTop: 0,
    safeTop: 47,
    safeBottom: 34,
    landscape: { top: 0, side: 47, bottom: 21 },
  },
  {
    id: 'pixel-10',
    platform: 'android',
    name: 'Pixel 10',
    width: 412,
    height: 924,
    dpr: 2.625,
    radius: 50.29,
    bezel: 9,
    cutout: 'punch',
    cutoutWidth: 32,
    cutoutHeight: 32,
    cutoutTop: 17,
    safeTop: 54,
    safeBottom: 24,
  },
  {
    id: 'pixel-10-pro-xl',
    platform: 'android',
    name: 'Pixel 10 Pro XL',
    width: 448,
    height: 998,
    dpr: 2.25,
    radius: 51,
    bezel: 9,
    cutout: 'punch',
    cutoutWidth: 31.33,
    cutoutHeight: 31.33,
    cutoutTop: 17.5,
    safeTop: 53,
    safeBottom: 24,
  },
];

export const DEFAULT_PHONE = 'iphone-18-pro';

/** The most phones a project draws beside each other. */
export const MOST_PHONES = 2;

/** The phone a second one starts as: of the other family. */
export function secondPhone(first: unknown): string {
  const other = phoneById(first).platform === 'ios' ? 'android' : 'ios';
  return (PHONES.find((phone) => phone.platform === other) as PhoneModel).id;
}

/** The phones a project draws, read from outside: one or two of the list; null for anything else. */
export function parsePhones(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MOST_PHONES) return null;
  return value.every((id) => PHONES.some((phone) => phone.id === id)) ? (value as string[]) : null;
}

/** A model by its id; the default one for an id that is not in the list. */
export function phoneById(id: unknown): PhoneModel {
  return (
    PHONES.find((phone) => phone.id === id) ??
    (PHONES.find((phone) => phone.id === DEFAULT_PHONE) as PhoneModel)
  );
}

/** Everything the drawing, the page and the system's pieces agree on, for one way of holding it. */
export interface Frame {
  /** The screen in this orientation, in CSS pixels. */
  readonly width: number;
  readonly height: number;
  /** What the app is told and lays itself out inside. */
  readonly insets: Insets;
  /** The hole in the glass, turned with the phone; `radius` is its corner radius. */
  readonly cutout: Box & { readonly radius: number; readonly kind: PhoneModel['cutout'] };
  /** The band the system draws its status bar in; null where it hides it (an iPhone on its side). */
  readonly bar: { readonly y: number; readonly height: number } | null;
  /** Where the clock's middle falls in the bar. */
  readonly clockX: number;
  /** The home indicator (the gesture pill). */
  readonly home: Box;
  readonly radius: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * The one source of a phone's geometry. Turned on its side, the top edge goes
 * to the LEFT (the way a phone is turned counter-clockwise): the cutout and
 * the system's insets travel there with it.
 */
export function frameOf(model: PhoneModel, orientation: Orientation): Frame {
  const side = orientation === 'landscape';
  const width = side ? model.height : model.width;
  const height = side ? model.width : model.height;
  const ios = model.platform === 'ios';

  let insets: Insets;
  if (!side) insets = { top: model.safeTop, right: 0, bottom: model.safeBottom, left: 0 };
  else if (ios) {
    const land = model.landscape ?? { top: 0, side: model.safeTop, bottom: 21 };
    insets = { top: land.top, right: land.side, bottom: land.bottom, left: land.side };
  } else {
    // Android keeps its status bar on the long top edge and pads the cutout's side.
    insets = {
      top: Math.min(24, model.safeTop),
      right: 0,
      bottom: model.safeBottom,
      left: model.safeTop,
    };
  }

  const across = (model.width - model.cutoutWidth) / 2;
  const radius =
    model.cutout === 'notch' ? 20 : Math.min(model.cutoutWidth, model.cutoutHeight) / 2;
  const cutout = side
    ? {
        x: model.cutoutTop,
        y: round2(across),
        width: model.cutoutHeight,
        height: model.cutoutWidth,
        radius,
        kind: model.cutout,
      }
    : {
        x: round2(across),
        y: model.cutoutTop,
        width: model.cutoutWidth,
        height: model.cutoutHeight,
        radius,
        kind: model.cutout,
      };

  // iOS hides its status bar on its side; Android keeps it.
  const bar = side
    ? ios
      ? null
      : { y: 0, height: insets.top }
    : model.cutout === 'island'
      ? { y: model.cutoutTop, height: model.cutoutHeight }
      : model.cutout === 'notch'
        ? { y: 0, height: model.cutoutHeight }
        : { y: 0, height: model.safeTop };

  // iOS centres the time in the ear left of the cutout; Android starts it from the left.
  const clockX = ios ? (side ? width / 2 : cutout.x / 2) : Math.max(16, insets.left + 16) + 14;

  const pillWidth = ios ? (side ? Math.round(width * 0.25) : 140) : Math.round(width * 0.3);
  const pillHeight = ios ? 5 : 4;
  const pillUp = ios ? 8 : 9;
  const home = {
    x: Math.round((width - pillWidth) / 2),
    y: height - pillUp - pillHeight,
    width: pillWidth,
    height: pillHeight,
  };

  return { width, height, insets, cutout, bar, clockX, home, radius: model.radius };
}

/** The bezel as drawn at a scale: never thinner than a hairline, so a small phone still reads as one. */
export function bezelAt(model: PhoneModel, scale: number): number {
  return Math.max(3, round2(model.bezel * scale));
}

/** The largest a phone is drawn anywhere: one and a half times its true size. */
export const MOST_DRAWN = 1.5;

/**
 * How much a phone shrinks to fit a box, bezel included; 1 when there is room
 * (true size: one CSS pixel of the app is one of the window). Never larger,
 * unless `most` says so.
 */
export function fitScale(
  model: PhoneModel,
  orientation: Orientation,
  boxWidth: number,
  boxHeight: number,
  most = 1,
): number {
  const frame = frameOf(model, orientation);
  const first = Math.min(
    boxWidth / (frame.width + model.bezel * 2),
    boxHeight / (frame.height + model.bezel * 2),
    most,
  );
  const bezel = bezelAt(model, first);
  const scale = Math.min(
    (boxWidth - bezel * 2) / frame.width,
    (boxHeight - bezel * 2) / frame.height,
    most,
  );
  return Math.max(0.05, Math.floor(scale * 1000) / 1000);
}

/** What the page is told about the device it is on, and what is drawn over it. */
export interface DeviceSpec {
  readonly model: string;
  readonly orientation: Orientation;
  readonly appearance: Appearance;
  /** How large the screen is on the window (`MOST_DRAWN` at most): the page keeps its own size. */
  readonly scale: number;
}

export function parseSpec(value: unknown): DeviceSpec | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.model !== 'string' || !PHONES.some((phone) => phone.id === raw.model)) return null;
  if (raw.orientation !== 'portrait' && raw.orientation !== 'landscape') return null;
  if (raw.appearance !== 'light' && raw.appearance !== 'dark') return null;
  const scale = raw.scale;
  if (typeof scale !== 'number' || !(scale >= 0.05 && scale <= MOST_DRAWN)) return null;
  return {
    model: raw.model,
    orientation: raw.orientation,
    appearance: raw.appearance,
    scale,
  };
}

/**
 * The browser the platform's own web view is: what a page reads in its user
 * agent. iOS reports Safari on the system's version; Android reports the
 * engine's own major version in the reduced form current browsers send.
 */
export function userAgentOf(platform: DevicePlatform, engineMajor: number): string {
  if (platform === 'ios') {
    return 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
  }
  return `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${engineMajor}.0.0.0 Mobile Safari/537.36`;
}

// ------------------------------------------------------------------ contract

/** Whether the project's dev server answers, and what it said. */
export interface ServerStatus {
  /** `running`: it answers for this project; `starting`: the press started it and it is not up yet. */
  readonly state: 'running' | 'starting' | 'stopped';
  /** The port it answers on. */
  readonly port: number | null;
  /** The page of the web build. */
  readonly url: string | null;
  /**
   * The server's own lines when it failed or asks something (a port in use),
   * as it wrote them, latest last. Empty when it has nothing to say.
   */
  readonly words: readonly string[];
}

/** RPC contract of the device domain. */

export interface DeviceDomain {
  methods: {
    /** The Expo project in this folder, or null when it is not one. */
    detect: { params: { readonly cwd: string }; result: ExpoProject | null };
    /**
     * The project's dev server: found on the ports the project may use, and
     * known by the folder it says it serves. `sessionId` is the terminal the
     * tab started it in, if any: its words are read when it fails.
     */
    status: {
      params: { readonly cwd: string; readonly sessionId: string | null };
      result: ServerStatus;
    };
    /** Tells a page of the device's own browser which device it is on, and draws the system's pieces. */
    show: {
      params: { readonly tabId: string; readonly spec: DeviceSpec };
      /** `insets`: whether the engine could tell the page its safe areas. */
      result: { readonly insets: boolean };
    };
    /** What the tab did by itself in a project: opened once, or closed by the person. */
    seen: { params: { readonly project: string }; result: 'opened' | 'closed' | null };
    markSeen: {
      params: { readonly project: string; readonly state: 'opened' | 'closed' };
      result: void;
    };
    /**
     * The phones a project draws, one or two beside each other, as the person last picked them
     * there; null before any pick.
     */
    phones: { params: { readonly project: string }; result: readonly string[] | null };
    setPhones: {
      params: { readonly project: string; readonly models: readonly string[] };
      result: void;
    };
  };
  events: {
    /** A Code thread's agent turned a Device tab's drawn phones. */
    agentRotate: { readonly threadId: string; readonly dockTabId: string };
  };
}
