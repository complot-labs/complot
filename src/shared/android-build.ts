/**
 * A project that runs in its own build rather than in Expo Go: the certain signs of it, the
 * Android package its config names, the link its development build opens, and the project's own
 * command that builds and installs it. Pure: the host reads the files and the server's lines.
 *
 * The signs, and only these: the project depends on the development client (`expo-dev-client`),
 * or the server has just printed the app's own complaint that a native module is missing, which
 * is what an app with native code says when it is opened in Expo Go.
 */

export type BuildReason = 'dev-client' | 'native-module';

/** How the press builds and installs the app: a script of the project's, or the tool's command. */
export type BuildPlan =
  | { readonly kind: 'script'; readonly name: string; readonly command: string }
  | { readonly kind: 'command'; readonly command: string };

/** The tool's own command, when the project has no script that only builds for Android. */
export const BUILD_COMMAND = 'npx expo run:android';

export interface BuildSigns {
  /** Why the project runs in its own build; null when nothing certain says so. */
  readonly reason: BuildReason | null;
  /** The server's own line that said a native module is missing. */
  readonly line: string | null;
  /** The project depends on the development client: its build opens a server from a link. */
  readonly devClient: boolean;
  /** The Android package the project's config names plainly; null when it does not. */
  readonly package: string | null;
  /** The scheme its development build answers (`exp+` and the slug); null without a slug. */
  readonly scheme: string | null;
  readonly build: BuildPlan;
}

/** What the Device tab is told about a project's own build. */
export interface AndroidBuildInfo {
  /** Why the project runs in its own build; null when it runs in Expo Go as far as is known. */
  readonly reason: BuildReason | null;
  /** The project's config names its Android package: without one there is nothing to open. */
  readonly package: string | null;
  /** The build is on the device asked about; null when no device was asked or no package is named. */
  readonly installed: boolean | null;
  /** A Java home new enough for the build was found (only looked for when one is needed). */
  readonly java: string | null;
  /** How the press builds it, for the terminal. */
  readonly build: BuildPlan;
  /** The build's terminal runs its command now. */
  readonly building: boolean;
  /** When the build's command started, while it runs. */
  readonly since: number | null;
  /** How the build's command ended: its exit code; null while it runs or when it did not end. */
  readonly exitCode: number | null;
  /** The tool's own words when the build stopped and failed. */
  readonly words: readonly string[];
}

export interface BuildFiles {
  /** `package.json`, parsed. */
  readonly manifest: unknown;
  /** `app.json`, parsed; null when there is none. */
  readonly appJson: unknown;
  /** The text of `app.config.*`; null when there is none. */
  readonly configText: string | null;
  /** The latest lines of the terminal the server runs in. */
  readonly serverLines: readonly string[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * What an app says, through the server, when its native code is not in the binary that runs it.
 * Each is the library's or React Native's own wording.
 */
const MISSING_NATIVE = [
  /doesn't seem to be linked/i,
  /\bnative module could not be found\b/i,
  /\bCannot find native module\b/,
  /TurboModuleRegistry\.getEnforcing\(\.\.\.\): '[^']+' could not be found/,
  /requireNativeComponent: "[^"]+" was not found in the UIManager/,
];

/** The server's line that says a native module is missing, the latest; null when none does. */
export function missingNativeLine(lines: readonly string[]): string | null {
  let found: string | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (MISSING_NATIVE.some((pattern) => pattern.test(line))) found = line;
  }
  if (found === null) return null;
  return found.length > 300 ? `${found.slice(0, 299)}…` : found;
}

function dependsOn(manifest: Record<string, unknown> | null, name: string): boolean {
  if (manifest === null) return false;
  for (const field of ['dependencies', 'devDependencies']) {
    const list = record(manifest[field]);
    if (list !== null && typeof list[name] === 'string') return true;
  }
  return false;
}

/** One value a config file writes plainly, as `key: 'value'`; null when it is absent or not one. */
function plainValue(text: string | null, key: string, shape: RegExp): string | null {
  if (text === null) return null;
  const found = new Set<string>();
  for (const match of text.matchAll(new RegExp(`\\b${key}\\s*:\\s*['"]([^'"\\n]+)['"]`, 'g'))) {
    const value = match[1] as string;
    if (shape.test(value)) found.add(value);
  }
  return found.size === 1 ? ([...found][0] as string) : null;
}

/** The Android package a project's config names: `app.json` first, then a plain `app.config`. */
export function packageOf(appJson: unknown, configText: string | null): string | null {
  const expo = record(record(appJson)?.expo);
  const named = record(expo?.android)?.package;
  if (typeof named === 'string' && PACKAGE.test(named)) return named;
  return plainValue(configText, 'package', PACKAGE);
}

function slugOf(appJson: unknown, configText: string | null): string | null {
  const slug = record(record(appJson)?.expo)?.slug;
  if (typeof slug === 'string' && SLUG.test(slug)) return slug;
  return plainValue(configText, 'slug', SLUG);
}

/**
 * A script whose whole command is the tool's Android build (`expo run:android` with flags):
 * nothing chained before or after it.
 */
const LONE_BUILD = /^\s*expo\s+run:android(\s+[\w=.:/@-]+)*\s*$/;

export function buildPlan(scripts: readonly (readonly [string, string])[]): BuildPlan {
  const lone = scripts.filter(([, command]) => LONE_BUILD.test(command));
  const chosen = lone.find(([name]) => name === 'android') ?? lone[0];
  if (chosen !== undefined) return { kind: 'script', name: chosen[0], command: chosen[1] };
  return { kind: 'command', command: BUILD_COMMAND };
}

function scriptsOf(manifest: Record<string, unknown> | null): [string, string][] {
  const scripts = record(manifest?.scripts);
  if (scripts === null) return [];
  return Object.entries(scripts)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .slice(0, 200);
}

/** Reads the signs of a project that runs in its own build. */
export function readBuildSigns(files: BuildFiles): BuildSigns {
  const manifest = record(files.manifest);
  const devClient = dependsOn(manifest, 'expo-dev-client');
  const line = missingNativeLine(files.serverLines);
  const slug = slugOf(files.appJson, files.configText);
  return {
    reason: devClient ? 'dev-client' : line !== null ? 'native-module' : null,
    line,
    devClient,
    package: packageOf(files.appJson, files.configText),
    scheme: slug === null ? null : `exp+${slug.toLowerCase()}`,
    build: buildPlan(scriptsOf(manifest)),
  };
}

/**
 * The link a development build opens to load a project from a server, as the tool makes it:
 * the server reached on the device's own loopback, which the bridge carries to this computer.
 */
export function devClientLink(scheme: string, port: number): string {
  return `${scheme}://expo-development-client/?url=${encodeURIComponent(`http://127.0.0.1:${port}`)}`;
}

/**
 * What the build tool said when it stopped: its failure and the reasons under it, as it wrote
 * them, the latest six. Progress lines are left out.
 */
const BUILD_SAYS = [
  /^FAILURE:/,
  /^\* What went wrong/,
  /^BUILD FAILED/,
  /^Execution failed\b/,
  // A reason under the failure; a task or a configured project is progress.
  /^\s*>\s+(?!Task\s|Configure\s)\S/,
  /^\s*(CommandError|Error|error|ERROR)\b/,
  /\b(Could not|Unable to|is not installed|not found|No Java|JAVA_HOME)\b/,
];

export function buildWords(lines: readonly string[]): string[] {
  const said: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || !BUILD_SAYS.some((pattern) => pattern.test(line))) continue;
    const words = line.length > 300 ? `${line.slice(0, 299)}…` : line;
    if (said.at(-1) !== words) said.push(words);
  }
  return said.slice(-6);
}
