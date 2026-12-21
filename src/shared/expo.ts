/**
 * An Expo project as the Device tab sees it, and what its dev server says.
 * Pure: the host reads the files and asks the server, this decides.
 *
 * The signs of an Expo app (both are needed): its `package.json` lists the
 * `expo` package (dependencies or devDependencies), and the folder has an app
 * config: `app.config.ts`, `.js`, `.mjs`, `.cjs`, `.json`, or an `app.json`
 * with an `expo` key. A library that only depends on `expo` has no app config
 * and is not an app.
 *
 * What the dev server says, measured on Expo's CLI (SDK 54): `GET /status`
 * answers `packager-status:running` with the header
 * `X-React-Native-Project-Root` naming the folder it serves; with web support
 * installed it serves the web build at `/` and prints
 * `Web is waiting on http://localhost:8081`; its manifest (`GET /` asked as a
 * phone, `expo-platform: ios`) carries the address it announces for the local
 * network (`extra.expoClient.hostUri`), the one it prints as
 * `Metro waiting on exp://192.168.1.5:8081`.
 */

export interface ExpoProject {
  /** The folder. */
  readonly root: string;
  /** The app's own name: its `app.json` name, else its package's. */
  readonly name: string;
  /** `react-dom` and `react-native-web` are installed: the server serves a web build. */
  readonly web: boolean;
  /** The ports its dev server may answer on, the likeliest first. */
  readonly ports: readonly number[];
  /** How the one press starts the server. */
  readonly start: StartPlan;
}

/** A script of the project's own, run by its package manager, or the CLI's own command. */
export type StartPlan =
  | { readonly kind: 'script'; readonly name: string; readonly command: string }
  | { readonly kind: 'command'; readonly command: string };

/** The CLI's own command, when the project has no script that only starts the server. */
export const START_COMMAND = 'npx expo start';

/**
 * Web support, installed by the CLI's own installer (it picks the versions
 * that match the project's SDK and the project's package manager).
 */
export const INSTALL_WEB_COMMAND =
  'npx expo install react-dom react-native-web @expo/metro-runtime';

/** Metro's own port, and the next ones the CLI offers when it is taken. */
const DEFAULT_PORTS = [8081, 8082, 8083, 8084];

const CONFIG_FILES = [
  'app.config.ts',
  'app.config.js',
  'app.config.mjs',
  'app.config.cjs',
  'app.config.json',
];

export interface ProjectFiles {
  readonly root: string;
  /** `package.json`, parsed; null when it is missing or not JSON. */
  readonly manifest: unknown;
  /** `app.json`, parsed; null when it is missing or not JSON. */
  readonly appJson: unknown;
  /** The names in the folder (its first level). */
  readonly names: readonly string[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function dependency(manifest: Record<string, unknown>, name: string): boolean {
  for (const field of ['dependencies', 'devDependencies']) {
    const list = record(manifest[field]);
    if (list !== null && typeof list[name] === 'string') return true;
  }
  return false;
}

/** The Expo app in a folder, or null when the folder is not one. */
export function readExpoProject(files: ProjectFiles): ExpoProject | null {
  const manifest = record(files.manifest);
  if (manifest === null || !dependency(manifest, 'expo')) return null;
  const appJson = record(files.appJson);
  const expoConfig = appJson === null ? null : record(appJson.expo);
  const names = new Set(files.names.map((name) => name.toLowerCase()));
  const config = expoConfig !== null || CONFIG_FILES.some((name) => names.has(name));
  if (!config) return null;

  const scripts = scriptsOf(manifest);
  const name =
    textOf(expoConfig?.name) ?? textOf(manifest.name) ?? lastPart(files.root) ?? 'Expo app';
  return {
    root: files.root,
    name,
    web: dependency(manifest, 'react-dom') && dependency(manifest, 'react-native-web'),
    ports: portsOf(scripts),
    start: startPlan(scripts),
  };
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 80) : null;
}

function lastPart(path: string): string | null {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '');
  return parts.at(-1) ?? null;
}

function scriptsOf(manifest: Record<string, unknown>): [string, string][] {
  const scripts = record(manifest.scripts);
  if (scripts === null) return [];
  return Object.entries(scripts)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .slice(0, 200);
}

/**
 * A script whose whole command is `expo start` with flags: nothing chained
 * before or after it, and none of the flags that open a browser or a
 * simulator on the computer (`--web`, `--ios`, `--android`).
 */
const LONE_START = /^\s*expo\s+start(\s+[\w=.:/@-]+)*\s*$/;
const OPENS_SOMETHING = /(^|\s)(--web|-w|--ios|-i|--android|-a)(\s|=|$)/;

export function startPlan(scripts: readonly (readonly [string, string])[]): StartPlan {
  const lone = scripts.filter(
    ([, command]) => LONE_START.test(command) && !OPENS_SOMETHING.test(command),
  );
  const chosen = lone.find(([name]) => name === 'start') ?? lone[0];
  if (chosen !== undefined) return { kind: 'script', name: chosen[0], command: chosen[1] };
  return { kind: 'command', command: START_COMMAND };
}

/** A port a script gives the server (`--port 8090`, `-p 8090`), then Metro's own ones. */
export function portsOf(scripts: readonly (readonly [string, string])[]): readonly number[] {
  const ports: number[] = [];
  for (const [, command] of scripts) {
    if (!/\bexpo\s+start\b/.test(command)) continue;
    const match = /(?:--port|-p)[\s=]+(\d{2,5})\b/.exec(command);
    const port = match === null ? null : Number(match[1]);
    if (port !== null && port > 0 && port < 65536 && !ports.includes(port)) ports.push(port);
  }
  for (const port of DEFAULT_PORTS) if (!ports.includes(port)) ports.push(port);
  return ports;
}

/** `GET /status` said it is a running dev server. */
export function isRunningStatus(body: string): boolean {
  return body.includes('packager-status:running');
}

/** Two paths name the same folder (Windows: any case, either slash, a trailing slash or not). */
/**
 * The folder a server names in its `X-React-Native-Project-Root` header. Expo's CLI sends it
 * percent-encoded (`D:%5Cwork%5Cshop`, measured on SDK 54 on Windows); a plain path passes as is.
 */
export function projectRootOf(header: string): string {
  try {
    return decodeURI(header);
  } catch {
    return header;
  }
}

export function sameFolder(a: string, b: string): boolean {
  const clean = (path: string): string =>
    path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return clean(a) === clean(b);
}

/** The ports of the local addresses a terminal printed (`http://localhost:8082`). */
export function portsInUrls(urls: readonly string[]): number[] {
  const ports: number[] = [];
  for (const url of urls) {
    const match = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})(?:\/|$)/i.exec(url);
    const port = match === null ? null : Number(match[1]);
    if (port !== null && port < 65536 && !ports.includes(port)) ports.push(port);
  }
  return ports;
}

const HOST_PORT = /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/;

/** The address the manifest announces for the local network (`192.168.1.5:8081`), or null. */
export function hostUriOf(manifest: unknown): string | null {
  const root = record(manifest);
  if (root === null) return null;
  const extra = record(root.extra);
  const candidates = [
    record(extra?.expoClient)?.hostUri,
    record(extra?.expoGo)?.debuggerHost,
    root.hostUri,
    root.debuggerHost,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && HOST_PORT.test(value)) return value;
  }
  return null;
}

/**
 * The manifest out of the server's answer: plain JSON, or the JSON part of a
 * `multipart/mixed` answer (what the CLI sends a client that accepts it).
 */
export function manifestOf(body: string, contentType: string | null): unknown {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType ?? '')?.[1];
  const parts = boundary === undefined ? [body] : body.split(`--${boundary}`);
  for (const part of parts) {
    const start = part.indexOf('{');
    const end = part.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      return JSON.parse(part.slice(start, end + 1));
    } catch {
      // not this part
    }
  }
  return null;
}

/** The link Expo's phone app opens for an announced address. */
export function expoLink(hostUri: string): string {
  return `exp://${hostUri}`;
}

/** `127.0.0.1:8081`, `localhost:8081`: this computer only, an address no phone can open. */
export function isLoopback(hostUri: string): boolean {
  return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)(:|$)/i.test(hostUri);
}

/**
 * The last `exp://` address a terminal printed whole (a delimiter after it) that a phone can
 * open, or null.
 */
export function linkInLines(lines: readonly string[]): string | null {
  let found: string | null = null;
  for (const line of lines) {
    for (const match of line.matchAll(/\bexp:\/\/([A-Za-z0-9.-]+(?::\d{1,5})?)(?=[\s'")\]>]|$)/g)) {
      const hostUri = match[1] as string;
      if (!isLoopback(hostUri)) found = expoLink(hostUri);
    }
  }
  return found;
}

/**
 * What the server said that the person must read: its errors and its
 * questions (a port in use asks for another), as it wrote them, the latest
 * four. Progress and announcements are left out.
 */
const SAYS = [
  /^\s*(CommandError|Error|error|ERROR)\b/,
  /\bEADDRINUSE\b/,
  /\b(already in use|is being used by|in use by another)\b/i,
  /^\s*\?\s+\S/,
  /\b(is not installed|are not installed|don't have the required dependencies|Cannot find module|Unable to resolve)\b/i,
  /\bnpm ERR!|\bERR_PNPM_/,
  /\bis not recognized as\b|\bcommand not found\b/i,
];

export function serverWords(lines: readonly string[]): string[] {
  const said: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || !SAYS.some((pattern) => pattern.test(line))) continue;
    const words = line.length > 300 ? `${line.slice(0, 299)}…` : line;
    if (said.at(-1) !== words) said.push(words);
  }
  return said.slice(-4);
}
