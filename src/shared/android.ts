/**
 * The Android source of the Device tab: the SDK on this computer, its emulator
 * devices and the phones plugged in with debugging on, each shown live.
 *
 * An emulator is shown by its own control interface (frames of its screen,
 * touches and keys, over gRPC on a local port the app gives it). A phone has
 * none: it is shown by the system's screen recording as a video stream
 * decoded in the page, and pressed by the debug bridge's input commands.
 */

export interface AndroidSdkInfo {
  readonly root: string;
  /** The SDK has the emulator package. */
  readonly emulator: boolean;
}

export type AndroidDeviceKind = 'emulator' | 'phone';

export interface AndroidDevice {
  /** The debug bridge's name for it (`emulator-5554`, a phone's serial). */
  readonly serial: string;
  /** An emulator's device name, when known. */
  readonly name: string | null;
  readonly label: string;
  readonly kind: AndroidDeviceKind;
  /** `unauthorized`: a phone waiting for the person to allow debugging on it. */
  readonly state: 'device' | 'offline' | 'unauthorized' | 'other';
  /** Started by the app: the app stops it when its tab or thread closes and when it quits. */
  readonly startedHere: boolean;
}

/** An emulator device that is not running. */
export interface AndroidStopped {
  /** The name it is started with. */
  readonly name: string;
  readonly label: string;
  /** A snapshot is there to start from: seconds instead of minutes. */
  readonly snapshot: boolean;
}

export interface AndroidStarting {
  readonly name: string;
  readonly label: string;
  /** `launching`: the emulator is starting; `booting`: Android is starting in it. */
  readonly phase: 'launching' | 'booting' | 'failed';
  /** When the start began, in ms since the epoch. */
  readonly since: number;
  readonly fromSnapshot: boolean;
  /** The emulator's own words when it failed. */
  readonly words: readonly string[];
}

export interface AndroidStatus {
  /** Null when no SDK with a debug bridge was found. */
  readonly sdk: AndroidSdkInfo | null;
  readonly running: readonly AndroidDevice[];
  readonly starting: readonly AndroidStarting[];
  readonly stopped: readonly AndroidStopped[];
}

/** How a device's screen arrives in the page. */
export type AndroidScreenMode = 'frames' | 'video';

/** A frame of an emulator's screen: RGBA pixels, scaled to fit the box the page asked for. */
export interface AndroidFrame {
  readonly serial: string;
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  /** The screen's own size in this orientation, in device pixels: where a touch lands. */
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly pixels: Uint8Array;
}

/** A piece of a phone's screen recording: H.264 in Annex B, as the system's recorder writes it. */
export interface AndroidVideo {
  readonly serial: string;
  readonly seq: number;
  /** A new recording began: the page starts a new decoder. */
  readonly reset: boolean;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly data: Uint8Array;
}

/** The phone keys the tab offers, as the W3C names the emulator takes. */
export const ANDROID_KEYS = {
  back: 'GoBack',
  home: 'GoHome',
  recents: 'AppSwitch',
  power: 'Power',
  volumeUp: 'AudioVolumeUp',
  volumeDown: 'AudioVolumeDown',
} as const;

export type AndroidKeyName = keyof typeof ANDROID_KEYS;

/** The same keys for the debug bridge (`input keyevent`), for phones. */
export const ANDROID_KEYCODES: Readonly<Record<string, number>> = {
  GoBack: 4,
  GoHome: 3,
  AppSwitch: 187,
  Power: 26,
  AudioVolumeUp: 24,
  AudioVolumeDown: 25,
  Enter: 66,
  Backspace: 67,
  Delete: 112,
  Tab: 61,
  Escape: 111,
  ArrowUp: 19,
  ArrowDown: 20,
  ArrowLeft: 21,
  ArrowRight: 22,
  Home: 122,
  End: 123,
};

/**
 * Text for the debug bridge's `input text`, which reads its argument through the device's
 * shell: a space is `%s`, and everything the shell would read is escaped.
 */
export function bridgeText(text: string): string {
  let out = '';
  for (const char of text) {
    if (char === ' ') out += '%s';
    else if (/[A-Za-z0-9]/.test(char)) out += char;
    else out += `\\${char}`;
  }
  return out;
}

/**
 * A point of a turned screen on the panel itself. A screen turned by quarters (0 upright, 1 and
 * 3 lying on either side, 2 upside down: the emulator's own numbering of its picture) shows the
 * panel turned, and an emulator takes its touches on the panel as it is built, upright.
 */
export function panelPoint(
  x: number,
  y: number,
  quarter: number,
  panel: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  const right = panel.width - 1;
  const bottom = panel.height - 1;
  switch (quarter) {
    case 1:
      return { x: right - y, y: x };
    case 2:
      return { x: right - x, y: bottom - y };
    case 3:
      return { x: y, y: bottom - x };
    default:
      return { x, y };
  }
}

/**
 * Where a point of the picture lands on the screen: the picture is the screen scaled down, so
 * the point is scaled up, and kept inside the screen.
 */
export function screenPoint(
  x: number,
  y: number,
  picture: { readonly width: number; readonly height: number },
  screen: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  const sx = picture.width > 0 ? screen.width / picture.width : 1;
  const sy = picture.height > 0 ? screen.height / picture.height : 1;
  const clamp = (value: number, max: number) => Math.min(Math.max(0, Math.round(value)), max - 1);
  return { x: clamp(x * sx, screen.width), y: clamp(y * sy, screen.height) };
}

/**
 * A size for the system's screen recorder inside a box: its encoder takes sizes in steps of 16,
 * so both sides are rounded down to 16, keeping the screen's proportions as near as that allows.
 */
export function recordSize(
  screen: { readonly width: number; readonly height: number },
  box: { readonly width: number; readonly height: number },
): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, box.width / screen.width, box.height / screen.height);
  const down16 = (value: number) => Math.max(16, Math.floor(value / 16) * 16);
  return { width: down16(screen.width * scale), height: down16(screen.height * scale) };
}

/** The codec string of an H.264 stream, read from its sequence parameter set (a NAL of type 7). */
export function avcCodec(sps: Uint8Array): string | null {
  // sps[0] is the NAL header; profile, constraints and level follow.
  if (sps.length < 4 || ((sps[0] ?? 0) & 0x1f) !== 7) return null;
  const hex = (value: number) => value.toString(16).padStart(2, '0');
  return `avc1.${hex(sps[1] ?? 0)}${hex(sps[2] ?? 0)}${hex(sps[3] ?? 0)}`;
}

/**
 * The NAL units of a piece of an Annex B stream that ends where a unit ends (the host sends the
 * recorder's output in such pieces), each without its start code.
 */
export function splitAnnexB(data: Uint8Array): Uint8Array[] {
  const starts: { at: number; size: number }[] = [];
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0) continue;
    if (data[i + 2] === 1) {
      starts.push({ at: i, size: 3 });
      i += 2;
    } else if (data[i + 2] === 0 && data[i + 3] === 1) {
      starts.push({ at: i, size: 4 });
      i += 3;
    }
  }
  return starts.map((start, n) =>
    data.subarray(start.at + start.size, starts[n + 1]?.at ?? data.length),
  );
}

/** Units joined back into Annex B, each after a four-byte start code: one access unit for a decoder. */
export function joinAnnexB(units: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(units.reduce((sum, unit) => sum + 4 + unit.length, 0));
  let at = 0;
  for (const unit of units) {
    out.set([0, 0, 0, 1], at);
    out.set(unit, at + 4);
    at += 4 + unit.length;
  }
  return out;
}
