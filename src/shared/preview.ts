import { readExpoProject } from './expo';

/**
 * The preview of web work in a Code thread: what a turn made that a browser
 * shows, and where. Pure: the host reads files, output and ports, this decides.
 *
 * Three things can be shown, in this order of preference:
 *  - a local server of the thread's project that answers `/` with a page. Its
 *    address is one the turn's commands or the thread's terminals printed, or
 *    a port held by a process the thread started. A server of another folder
 *    or of another program is never taken;
 *  - a page file the turn made or changed (an `.html` in the folder), served
 *    read-only by the app on this computer's loopback address;
 *  - a web project (its own dev script runs a known web tool, or a page sits
 *    at its root beside a dev script) with no server: one press starts it.
 */

/** What the side panel shows for a thread. */
export type PreviewTarget =
  /** A server of the project that answers with a page. `refreshes`: it reloads the page itself. */
  | {
      readonly kind: 'server';
      readonly url: string;
      readonly root: string;
      readonly refreshes: boolean;
    }
  /** A page file, served by the app on loopback. `path` is the file, absolute. */
  | { readonly kind: 'file'; readonly url: string; readonly root: string; readonly path: string }
  /** A web project with no server: its own script, started on a press. */
  | {
      readonly kind: 'start';
      readonly root: string;
      /** The project's own name for it (its package's name, else its folder's). */
      readonly name: string;
      readonly script: string;
      readonly command: string;
    };

/** A thread's preview as the host keeps it. */
export interface PreviewState {
  readonly threadId: string;
  readonly target: PreviewTarget | null;
  /** The person closed the preview's tab in this thread: it does not come back by itself. */
  readonly closed: boolean;
  /** The last turn the preview was decided for. */
  readonly turnId: string | null;
}

/** Something to show, said while a turn works (`progress`) or when it ended (`end`). */
export interface PreviewChange {
  readonly threadId: string;
  readonly turnId: string | null;
  readonly target: PreviewTarget;
  readonly phase: 'progress' | 'end';
  /** The page should be loaded again: the turn changed files and the server does not refresh it. */
  readonly reload: boolean;
  /** The turn made or changed something a browser shows, or started the server just now. */
  readonly news: boolean;
}

/** The server the person started with the preview's one press, as it is now. */
export interface PreviewServerStatus {
  readonly state: 'running' | 'starting' | 'stopped';
  readonly url: string | null;
  /** What the server said that the person must read (its errors and questions). */
  readonly words: readonly string[];
}

/** What an empty page tab can open for its thread right now. */
export interface PreviewOffers {
  /** Addresses of the thread's own servers that answer with a page, the newest first. */
  readonly running: readonly string[];
  /** The thread's web project and the script that starts its server; null when one answers already. */
  readonly start: Extract<PreviewTarget, { kind: 'start' }> | null;
}

export interface PreviewDomain {
  methods: {
    /** Asked when a page tab with no page comes to the front. Only this thread's own servers. */
    offers: { params: { readonly threadId: string }; result: PreviewOffers };
    /** What the thread's preview is now (a page file's address is made live again). */
    state: { params: { readonly threadId: string }; result: PreviewState };
    /** The person closed the preview (or opened it again). */
    setClosed: { params: { readonly threadId: string; readonly closed: boolean }; result: void };
    /** The server started with the one press, in the terminal `sessionId`. */
    status: {
      params: { readonly threadId: string; readonly sessionId: string | null };
      result: PreviewServerStatus;
    };
  };
  events: {
    changed: PreviewChange;
  };
}

// ------------------------------------------------------------ addresses

// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape sequences of a terminal
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
const LOCAL_ADDRESS =
  /\b(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(\/[^\s"'<>`|\\^{}()[\]]*)?/gi;
/** "listening on port 3000", "Server running at port 8080": a port said without an address. */
const SAID_PORT =
  /\b(?:listening|running|started|serving|available|server)\b[^\n]{0,40}?\bport\s*:?\s*(\d{2,5})\b/gi;
const TRAILING = /[.,;:!?'"]+$/;
/** A line about a port someone else holds ("Port 3000 is in use"): its address is not ours. */
const TAKEN = /\b(already|in use|being used|EADDRINUSE|another (process|program))\b/i;

/** One address a server printed, written as the panel opens it. */
export interface PrintedAddress {
  readonly url: string;
  readonly port: number;
}

/**
 * The local server addresses in a command's output, in the order printed:
 * `http://localhost:5173/`, `127.0.0.1:8000`, `http://[::]:8000/`, or a port
 * said in words ("listening on port 3000"). An address of the local network
 * (`192.168.1.5:5173`) is left out: the panel opens this computer's own.
 */
export function addressesIn(output: string): PrintedAddress[] {
  const text = output.replace(ESCAPES, '');
  const found: PrintedAddress[] = [];
  const add = (scheme: string, port: number, path: string): void => {
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return;
    const url = `${scheme}://localhost:${port}${path === '' ? '/' : path}`;
    if (!found.some((item) => item.url === url)) found.push({ url, port });
  };
  for (const line of text.split(/\r?\n/)) {
    if (TAKEN.test(line)) continue;
    let matched = false;
    for (const match of line.matchAll(LOCAL_ADDRESS)) {
      matched = true;
      const scheme = (match[1] ?? 'http://').toLowerCase().startsWith('https') ? 'https' : 'http';
      add(scheme, Number(match[3]), (match[4] ?? '').replace(TRAILING, ''));
    }
    if (matched) continue;
    for (const match of line.matchAll(SAID_PORT)) add('http', Number(match[1]), '');
  }
  return found;
}

/** The address's origin (`http://localhost:5173`), or null for one that is not an address. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The port of a local address, or null. */
export function portOf(url: string): number | null {
  try {
    const parsed = new URL(url);
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

// -------------------------------------------------------------- servers

/** What one look at a candidate's `/` found. */
export interface Probe {
  readonly url: string;
  /** `page`: it answered `/` with a page; `other`: it answered something else; null: nothing. */
  readonly answer: 'page' | 'other' | null;
}

/** An answer to `GET /` is a page: HTML, or a redirect (a server that sends `/` to its start). */
export function isPageAnswer(status: number, contentType: string | null): boolean {
  if (status >= 300 && status < 400) return true;
  return status >= 200 && status < 300 && /\btext\/html\b/i.test(contentType ?? '');
}

/**
 * Of several servers, the one to show: the first, in the order given (the
 * likeliest first), that answers `/` with a page. A data server beside a page
 * server answers with something else and is passed over. Null when none does.
 */
export function choosePage(probes: readonly Probe[]): string | null {
  return probes.find((probe) => probe.answer === 'page')?.url ?? null;
}

// ------------------------------------------------------------- projects

/** A web tool a dev script may run: `refreshes` when its server reloads the page itself. */
interface WebTool {
  readonly id: string;
  readonly runs: RegExp;
  readonly refreshes: boolean;
}

const WEB_TOOLS: readonly WebTool[] = [
  { id: 'vite', runs: /(^|[\s/])vite(\s+(dev|serve)\b|\s+--?[a-z]|\s*$)/, refreshes: true },
  { id: 'next', runs: /(^|[\s/])next\s+dev\b/, refreshes: true },
  { id: 'astro', runs: /(^|[\s/])astro\s+dev\b/, refreshes: true },
  { id: 'nuxt', runs: /(^|[\s/])nuxi?\s+dev\b/, refreshes: true },
  { id: 'remix', runs: /(^|[\s/])remix\s+(vite:)?dev\b/, refreshes: true },
  { id: 'react-router', runs: /(^|[\s/])react-router\s+dev\b/, refreshes: true },
  { id: 'svelte-kit', runs: /(^|[\s/])svelte-kit\s+dev\b/, refreshes: true },
  { id: 'react-scripts', runs: /(^|[\s/])react-scripts\s+start\b/, refreshes: true },
  { id: 'vue-cli', runs: /(^|[\s/])vue-cli-service\s+serve\b/, refreshes: true },
  { id: 'angular', runs: /(^|[\s/])ng\s+serve\b/, refreshes: true },
  { id: 'gatsby', runs: /(^|[\s/])gatsby\s+develop\b/, refreshes: true },
  { id: 'webpack', runs: /(^|[\s/])(webpack\s+serve|webpack-dev-server)\b/, refreshes: true },
  { id: 'rsbuild', runs: /(^|[\s/])(rsbuild\s+dev|rspack\s+serve)\b/, refreshes: true },
  { id: 'parcel', runs: /(^|[\s/])parcel(\s+serve)?\s+\S+\.html?\b/, refreshes: true },
  { id: 'vitepress', runs: /(^|[\s/])vitepress\s+dev\b/, refreshes: true },
  { id: 'docusaurus', runs: /(^|[\s/])docusaurus\s+start\b/, refreshes: true },
  { id: 'eleventy', runs: /(^|[\s/])(eleventy|@11ty\/eleventy)\b.*--serve\b/, refreshes: true },
  { id: 'live-server', runs: /(^|[\s/])(live-server|five-server|lite-server)\b/, refreshes: true },
  { id: 'browser-sync', runs: /(^|[\s/])browser-sync\s+start\b/, refreshes: true },
  { id: 'http-server', runs: /(^|[\s/])http-server\b/, refreshes: false },
  { id: 'serve', runs: /(^|[\s/])serve(\s|$)/, refreshes: false },
  { id: 'python', runs: /(^|[\s/])py(thon3?)?\s+-m\s+http\.server\b/, refreshes: false },
];

/** Script names a person starts a web project with, the likeliest first. */
const DEV_NAMES = ['dev', 'start', 'serve', 'develop', 'preview'];

/** A web project with no server running: what its one press runs. */
export interface WebProject {
  readonly root: string;
  readonly name: string;
  readonly script: string;
  readonly command: string;
  /** The web tool its script runs; null for a script of its own beside a page at the root. */
  readonly tool: string | null;
  /** Its server reloads the page by itself when files change. */
  readonly refreshes: boolean;
}

/** What the host read of a folder. */
export interface FolderFiles {
  readonly root: string;
  /** `package.json`, parsed; null when it is missing or not JSON. */
  readonly manifest: unknown;
  /** `app.json`, parsed; null when it is missing (it tells an Expo app). */
  readonly appJson: unknown;
  /** The names at the folder's first level. */
  readonly names: readonly string[];
}

const recordOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** The web tool a script's command runs, or null. */
export function toolOf(command: string): WebTool | null {
  // Only the part that runs the server: `vite build && vite preview` runs `vite preview`.
  const parts = command.split(/&&|\|\||;/).map((part) => part.trim());
  for (const part of parts.reverse()) {
    if (/\bbuild\b/.test(part) && !/\bserve\b|\bdev\b|\bstart\b/.test(part)) continue;
    const tool = WEB_TOOLS.find((item) => item.runs.test(part));
    if (tool !== undefined) return tool;
  }
  return null;
}

/** An Expo app: the Device tab shows it, never the preview. */
export function isExpoFolder(files: FolderFiles): boolean {
  return (
    readExpoProject({
      root: files.root,
      manifest: files.manifest,
      appJson: files.appJson,
      names: files.names,
    }) !== null
  );
}

/** The folder holds a page at its root. */
export function hasRootPage(names: readonly string[]): boolean {
  return names.some((name) => /^index\.html?$/i.test(name));
}

/**
 * The web project in a folder, or null: a dev script that runs a known web
 * tool, else a page at its root beside a script named like a start. An Expo
 * app is not one (the Device tab shows it).
 */
export function readWebProject(files: FolderFiles): WebProject | null {
  const read = readScripts(files);
  if (read === null) return null;
  const { name, ordered } = read;
  for (const [script, command] of ordered) {
    const tool = toolOf(command);
    if (tool !== null) {
      return { root: files.root, name, script, command, tool: tool.id, refreshes: tool.refreshes };
    }
  }
  return hasRootPage(files.names) ? readOwnServer(files) : null;
}

/**
 * The project's script named like a start (`dev`, `start`, `serve`), whatever it runs. For an
 * offer the person sees and presses, never to decide by itself that a folder is a web project.
 */
export function readOwnServer(files: FolderFiles): WebProject | null {
  const read = readScripts(files);
  const own = read?.ordered.find(([script]) => DEV_NAMES.slice(0, 3).includes(script));
  return read === null || own === undefined
    ? null
    : {
        root: files.root,
        name: read.name,
        script: own[0],
        command: own[1],
        tool: null,
        refreshes: false,
      };
}

/** A project's name and its scripts, the likeliest to start it first. Null for none, or an Expo app. */
function readScripts(
  files: FolderFiles,
): { readonly name: string; readonly ordered: readonly (readonly [string, string])[] } | null {
  const manifest = recordOf(files.manifest);
  if (manifest === null || isExpoFolder(files)) return null;
  const scripts = Object.entries(recordOf(manifest.scripts) ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .slice(0, 200);
  const rank = (name: string): number => {
    const at = DEV_NAMES.indexOf(name);
    return at < 0 ? DEV_NAMES.length : at;
  };
  const name =
    (typeof manifest.name === 'string' && manifest.name.trim() !== ''
      ? manifest.name.trim().slice(0, 80)
      : null) ??
    files.root
      .split(/[\\/]+/)
      .filter((part) => part !== '')
      .at(-1) ??
    'Web';
  return { name, ordered: [...scripts].sort((a, b) => rank(a[0]) - rank(b[0])) };
}

// ---------------------------------------------------------------- files

const PAGE = /\.html?$/i;
/** Files a browser never shows: notes, locks, settings of tools, tests. */
const NOT_SHOWN =
  /(\.(md|mdx|txt|lock|log|ya?ml|toml|ini|env)$|(^|[\\/])(\.[^\\/]+|license|readme[^\\/]*|package-lock\.json|pnpm-lock\.yaml)$|\.(test|spec)\.[a-z]+$)/i;

export function isPageFile(path: string): boolean {
  return PAGE.test(path);
}

/** A file a browser may show, or that changes what one shows. */
export function isShownFile(path: string): boolean {
  return !NOT_SHOWN.test(path);
}

/**
 * The page to show of the page files a turn made or changed: an `index.html`
 * first (the shallowest), else the last one written. Each path is given from
 * the folder (`site/index.html`), with forward or back slashes.
 */
export function choosePageFile(paths: readonly string[]): string | null {
  const pages = paths.filter(isPageFile);
  const depth = (path: string): number => path.split(/[\\/]+/).length;
  const index = pages
    .filter((path) => /(^|[\\/])index\.html?$/i.test(path))
    .sort((a, b) => depth(a) - depth(b))[0];
  return index ?? pages.at(-1) ?? null;
}
