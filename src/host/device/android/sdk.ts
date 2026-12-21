import { access, readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

/**
 * The Android SDK, found where people keep it. Nothing is set on the computer:
 * the app looks, in this order, at the two usual variables when they are set,
 * the default folder under the local app data, an `Android\Sdk` folder at a
 * drive's root, then a folder the person picked (remembered by the app). An
 * SDK counts when it has the debug bridge; the emulator is optional (a phone
 * needs only the bridge). Whatever the app starts is handed the SDK's place.
 */

export interface AndroidSdk {
  readonly root: string;
  readonly adb: string;
  /** Null when the SDK has no emulator package. */
  readonly emulator: string | null;
}

export interface SdkPlaces {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Drive letters to look at, `C` to `Z` by default. */
  readonly drives?: readonly string[];
  /** The folder the person picked, if any. */
  readonly picked?: string | null;
}

const DRIVES = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Every folder an SDK may be in, in the order they are tried, each once. */
export function sdkCandidates(places: SdkPlaces): string[] {
  const out: string[] = [];
  const add = (path: string | null | undefined): void => {
    if (typeof path !== 'string' || path.trim() === '' || !isAbsolute(path.trim())) return;
    const clean = path.trim().replace(/[\\/]+$/, '');
    if (!out.some((known) => known.toLowerCase() === clean.toLowerCase())) out.push(clean);
  };
  add(places.env.ANDROID_HOME);
  add(places.env.ANDROID_SDK_ROOT);
  const local = places.env.LOCALAPPDATA;
  if (local) add(join(local, 'Android', 'Sdk'));
  for (const drive of places.drives ?? DRIVES) add(`${drive}:\\Android\\Sdk`);
  add(places.picked);
  return out;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** The SDK in a folder, or null when it has no debug bridge. */
export async function sdkAt(root: string): Promise<AndroidSdk | null> {
  const adb = join(root, 'platform-tools', 'adb.exe');
  if (!(await exists(adb))) return null;
  const emulator = join(root, 'emulator', 'emulator.exe');
  return { root, adb, emulator: (await exists(emulator)) ? emulator : null };
}

export async function findSdk(places: SdkPlaces): Promise<AndroidSdk | null> {
  for (const root of sdkCandidates(places)) {
    const sdk = await sdkAt(root);
    if (sdk !== null) return sdk;
  }
  return null;
}

/** What a started program needs to find the SDK, set for that program only. */
export function sdkEnv(sdk: AndroidSdk): Record<string, string> {
  return { ANDROID_HOME: sdk.root, ANDROID_SDK_ROOT: sdk.root };
}

/** Where the emulator keeps its devices: its own variables first, then `~\.android\avd`. */
export function avdHome(env: Readonly<Record<string, string | undefined>>): string {
  if (env.ANDROID_AVD_HOME) return env.ANDROID_AVD_HOME;
  if (env.ANDROID_USER_HOME) return join(env.ANDROID_USER_HOME, 'avd');
  return join(env.USERPROFILE || homedir(), '.android', 'avd');
}

/** `key=value` lines, as the emulator writes its `.ini` files. */
export function parseIni(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('=');
    if (at <= 0 || line.trimStart().startsWith('#')) continue;
    out.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  return out;
}

export interface EmulatorDevice {
  /** The name the emulator is started with (`-avd`). */
  readonly name: string;
  /** Its own name for people ("Pixel 9 API 36"). */
  readonly label: string;
  readonly width: number;
  readonly height: number;
  /** A snapshot to start from exists: a start takes seconds instead of minutes. */
  readonly snapshot: boolean;
}

/** The emulator devices on this computer, read from their folders. */
export async function listEmulatorDevices(home: string): Promise<EmulatorDevice[]> {
  let names: string[];
  try {
    names = await readdir(home);
  } catch {
    return [];
  }
  const devices: EmulatorDevice[] = [];
  for (const file of names.filter((name) => name.toLowerCase().endsWith('.ini')).sort()) {
    const name = file.slice(0, -4);
    if (!/^[\w.-]+$/.test(name)) continue;
    const pointer = parseIni(await readFile(join(home, file), 'utf8').catch(() => ''));
    const folder = pointer.get('path') ?? join(home, `${name}.avd`);
    const config = parseIni(await readFile(join(folder, 'config.ini'), 'utf8').catch(() => ''));
    if (config.size === 0) continue;
    devices.push({
      name,
      label: config.get('avd.ini.displayname') || name.replace(/_/g, ' '),
      width: Number(config.get('hw.lcd.width')) || 0,
      height: Number(config.get('hw.lcd.height')) || 0,
      snapshot: await exists(join(folder, 'snapshots', 'default_boot', 'snapshot.pb')),
    });
  }
  return devices;
}

export type AdbState = 'device' | 'offline' | 'unauthorized' | 'other';

export interface AdbDevice {
  readonly serial: string;
  readonly state: AdbState;
  /** `model:` from the list, with its underscores as spaces; null when not given. */
  readonly model: string | null;
  readonly emulator: boolean;
}

/** `adb devices -l`, read. */
export function parseAdbDevices(out: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const line of out.split(/\r?\n/)) {
    const match =
      /^(\S+)\s+(device|offline|unauthorized|authorizing|no permissions|recovery|sideload|bootloader|host)\b(.*)$/.exec(
        line.trim(),
      );
    if (match === null || line.startsWith('List of devices')) continue;
    const [, serial = '', state = '', rest = ''] = match;
    const model = /\bmodel:(\S+)/.exec(rest)?.[1]?.replace(/_/g, ' ') ?? null;
    devices.push({
      serial,
      state:
        state === 'device' || state === 'offline' || state === 'unauthorized' ? state : 'other',
      model,
      emulator: /^emulator-\d+$/.test(serial),
    });
  }
  return devices;
}
