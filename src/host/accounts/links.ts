/**
 * An added account is the same tool with another sign-in. Its folder keeps only what is the
 * account's own (the sign-in, and for Claude Code its identity file); everything else in it is the
 * tool's own home, linked: each directory a junction of the same name (no privilege needed on
 * Windows), the few top-level settings and instructions files a hard link (a copy where a link
 * cannot be made). The links are checked before every start: a settings file the tool rewrote in
 * one place (so the two came apart) is joined again, the newer one winning.
 *
 * What each tool keeps where, read on this computer (names only) on 2026-12-15:
 *  - Claude Code 2.1.347: its own = `.credentials.json`, `.claude.json` (inside the folder when
 *    `CLAUDE_CONFIG_DIR` is set; the first home's is `~/.claude.json`). `backups` holds copies of
 *    `.claude.json`, so it is the account's own too. Conversations: `projects`.
 *  - Codex 0.177.4: its own = `auth.json` and its locks. `app-server-daemon`,
 *    `app-server-control` and `process_manager` belong to running processes (a daemon signed in
 *    to one account) and are never shared. Its state databases follow `CODEX_SQLITE_HOME` (the
 *    installed program reads it), set to the first home. Conversations: `sessions`,
 *    `archived_sessions`.
 *  - Grok 1.0.112 needs none of this: it reads its sign-in from `GROK_AUTH_PATH` (see `plans.ts`).
 *
 * Removing an added account is the one place where a mistake would destroy the person's data, so
 * `removeAddedHome` removes links as links, never walks into one, and refuses to delete anything
 * whose real path is outside the added folder.
 */
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export interface LinkSpec {
  /** The variable that moves the tool's home, and so names the person's own when they set it. */
  readonly variable: string;
  /** The tool's own home when the variable is not set, under the person's profile. */
  readonly defaultHome: string;
  /** Top-level names that are the account's own: never linked, never touched. */
  readonly own: readonly string[];
  /** Directories never shared: they belong to a running process or to one account. */
  readonly skip: readonly string[];
  /** Top-level settings and instructions files, hard-linked. Never a database or a lock. */
  readonly files: readonly string[];
  /** Directories that hold conversations: a folder from before the links gives its files back. */
  readonly conversations: readonly string[];
}

export const LINK_SPECS: Readonly<Record<string, LinkSpec>> = {
  claude: {
    variable: 'CLAUDE_CONFIG_DIR',
    defaultHome: '.claude',
    own: ['.credentials.json', '.claude.json', 'backups'],
    skip: [],
    files: ['settings.json', 'CLAUDE.md', 'keybindings.json'],
    conversations: ['projects'],
  },
  codex: {
    variable: 'CODEX_HOME',
    defaultHome: '.codex',
    own: ['auth.json', 'auth.json.lock', 'auth.lock'],
    skip: ['app-server-daemon', 'app-server-control', 'process_manager'],
    files: ['config.toml', 'AGENTS.md', 'AGENTS.override.md'],
    conversations: ['sessions', 'archived_sessions'],
  },
};

/** Written in an added folder once its links are made: a folder without it is from before them. */
export const LINKED_MARK = '.complot-linked';
/** Where a folder from before the links keeps what it held under a name that is now linked. */
export const KEPT = 'kept-before-links';

/** The tool's own home: the folder the person set in the tool's variable, else the default. */
export function ownHomeOf(
  spec: Pick<LinkSpec, 'variable' | 'defaultHome'>,
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): string {
  const set = env[spec.variable]?.trim();
  return set !== undefined && set !== '' ? resolve(set) : join(home, spec.defaultHome);
}

function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path !== '' && !path.startsWith('..') && !isAbsolute(path);
}

function samePath(a: string, b: string): boolean {
  return resolve(a).toLowerCase() === resolve(b).toLowerCase();
}

function lstatOrNull(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// ------------------------------------------------------------------- removal

/**
 * Deletes an added account's folder: only a folder strictly inside `root` (the app's accounts
 * folder), by its path and by its real path. Links inside it are removed as links and never
 * walked into; anything else whose real path is not inside the folder stops the removal.
 */
export function removeAddedHome(folder: string, root: string): void {
  if (!inside(resolve(root), resolve(folder))) {
    throw new Error('That folder is not one the app made');
  }
  const stat = lstatOrNull(folder);
  if (stat === null) return;
  // The folder itself a link: the link goes, never what it points at.
  if (stat.isSymbolicLink()) {
    unlinkSync(folder);
    return;
  }
  const real = realpathSync.native(folder);
  if (!inside(realpathSync.native(root), real)) {
    throw new Error('That folder is not one the app made');
  }
  removeTree(folder, real);
  rmdirSync(folder);
}

function removeTree(dir: string, realFolder: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      // A junction or a link: only the link itself.
      unlinkSync(path);
      continue;
    }
    // Anything else must really be inside the folder (a reparse point that does not say it is
    // a link would resolve elsewhere, and is refused).
    if (!inside(realFolder, realpathSync.native(path))) {
      throw new Error('Something in that folder leads outside it, so nothing more was deleted');
    }
    if (stat.isDirectory()) {
      removeTree(path, realFolder);
      rmdirSync(path);
    } else {
      // A hard link loses this name only: the tool's own file stays.
      unlinkSync(path);
    }
  }
}

// ------------------------------------------------------------------- linking

/** Moves a file, across volumes when it must. */
function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    copyFileSync(from, to);
    unlinkSync(from);
  }
}

/** A free name for `name` under `<folder>/kept-before-links`. */
function keptPath(folder: string, name: string): string {
  const base = join(folder, KEPT, name);
  let path = base;
  for (let n = 2; existsSync(path); n++) path = `${base}-${n}`;
  return path;
}

/**
 * Gives a folder's conversation files to the tool's own home: each file whose name is not there
 * yet is moved there; one that is stays where it was. Returns how many stayed.
 */
function giveBack(from: string, to: string): number {
  let stayed = 0;
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const target = join(to, name);
    const stat = lstatSync(source);
    if (stat.isSymbolicLink()) {
      stayed++;
    } else if (stat.isDirectory()) {
      stayed += giveBack(source, target);
      if (readdirSync(source).length === 0) rmdirSync(source);
    } else if (lstatOrNull(target) === null) {
      move(source, target);
    } else {
      stayed++;
    }
  }
  return stayed;
}

/** Puts a real entry of the added folder out of the way of a link, inside the folder. */
function keep(folder: string, name: string): void {
  const path = join(folder, name);
  const stat = lstatSync(path);
  if (stat.isDirectory() && readdirSync(path).length === 0) {
    rmdirSync(path);
    return;
  }
  move(path, keptPath(folder, name));
}

function junction(target: string, path: string): void {
  symlinkSync(target, path, 'junction');
}

/** The directory names of the tool's own home that an added folder links to. */
function sharedDirectories(spec: LinkSpec, own: string): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(own, { withFileTypes: true })) {
    if (spec.own.includes(entry.name) || spec.skip.includes(entry.name)) continue;
    const path = join(own, entry.name);
    const directory = entry.isDirectory() || (entry.isSymbolicLink() && isDirectory(path));
    if (directory) names.push(entry.name);
  }
  return names;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function sameFile(a: string, b: string): boolean {
  const one = statSync(a, { bigint: true });
  const two = statSync(b, { bigint: true });
  return one.ino === two.ino && one.dev === two.dev;
}

/** A hard link at `path` to `target`; a copy where the volume or the system refuses one. */
function hardLink(target: string, path: string): void {
  try {
    linkSync(target, path);
  } catch {
    copyFileSync(target, path);
  }
}

/**
 * One settings file, brought back to one: the tool's own and the added folder's the same file
 * (or the same text, where only a copy could be made). When they came apart, the newer wins.
 * `first`: the folder is from before the links, and its own copy is put aside, never preferred.
 */
function joinFile(own: string, added: string, first: boolean, folder: string, name: string): void {
  const ownStat = lstatOrNull(own);
  let addedStat = lstatOrNull(added);
  if (addedStat?.isSymbolicLink() === true || addedStat?.isDirectory() === true) {
    keep(folder, name);
    addedStat = null;
  }
  if (first && addedStat !== null) {
    keep(folder, name);
    addedStat = null;
  }
  if (ownStat === null) {
    // Made in the added account only: it becomes the tool's own, and is linked back.
    if (addedStat === null) return;
    move(added, own);
    hardLink(own, added);
    return;
  }
  if (addedStat === null) {
    hardLink(own, added);
    return;
  }
  if (sameFile(own, added)) return;
  const ownText = readFileSync(own);
  const addedText = readFileSync(added);
  if (!ownText.equals(addedText) && addedStat.mtimeMs > ownStat.mtimeMs) {
    // Rewritten in the added account: written into the tool's own file, which keeps its links.
    writeFileSync(own, addedText);
  }
  unlinkSync(added);
  hardLink(own, added);
}

/**
 * Makes or remakes the links of an added folder to the tool's own home. A folder from before the
 * links (no `LINKED_MARK`) first gives its conversation files to the own home and puts the rest
 * of what it held under a linked name aside, inside itself.
 */
export function linkHome(spec: LinkSpec, own: string, folder: string): void {
  mkdirSync(folder, { recursive: true });
  const first = !existsSync(join(folder, LINKED_MARK));
  if (!existsSync(own)) return;
  // Conversations always have a place in the own home, so every account's land there.
  for (const name of spec.conversations) mkdirSync(join(own, name), { recursive: true });
  for (const name of sharedDirectories(spec, own)) {
    const target = join(own, name);
    const path = join(folder, name);
    const stat = lstatOrNull(path);
    if (stat?.isSymbolicLink() === true) {
      if (samePath(readlinkSync(path), target)) continue;
      unlinkSync(path);
    } else if (stat?.isDirectory() === true) {
      if (spec.conversations.includes(name)) giveBack(path, target);
      keep(folder, name);
    } else if (stat !== null) {
      keep(folder, name);
    }
    junction(target, path);
  }
  for (const name of spec.files) {
    joinFile(join(own, name), join(folder, name), first, folder, name);
  }
  if (first) writeFileSync(join(folder, LINKED_MARK), '');
}

/**
 * A folder from before the links whose tool needs no links (Grok): its conversation files go to
 * the tool's own home once, the rest stays where it is.
 */
export function giveBackOnce(conversations: readonly string[], own: string, folder: string): void {
  if (!existsSync(folder) || existsSync(join(folder, LINKED_MARK))) return;
  for (const name of conversations) {
    const path = join(folder, name);
    const stat = lstatOrNull(path);
    if (stat?.isDirectory() !== true) continue;
    mkdirSync(join(own, name), { recursive: true });
    giveBack(path, join(own, name));
    if (existsSync(path)) keep(folder, name);
  }
  writeFileSync(join(folder, LINKED_MARK), '');
}

// --------------------------------------------------------- Claude Code's servers

/**
 * The person's own MCP servers for an added Claude Code account: the key `mcpServers` of the
 * first home's `.claude.json`, put into the added one's before each start, and nothing else of
 * it. Written only when it changed.
 */
export function shareMcpServers(ownFile: string, addedFile: string): void {
  const own = readJson(ownFile);
  if (own === null || own === undefined) return;
  const added = readJson(addedFile);
  // Being written by the tool, or not an object: left as it is, never replaced.
  if (added === undefined) return;
  const servers = own.mcpServers;
  if (JSON.stringify(added?.mcpServers) === JSON.stringify(servers)) return;
  const next = { ...(added ?? {}) };
  if (servers === undefined) delete next.mcpServers;
  else next.mcpServers = servers;
  writeFileSync(addedFile, `${JSON.stringify(next, null, 2)}\n`);
}

/** A JSON object file: `null` when it is missing, `undefined` when it is not a whole object. */
function readJson(path: string): Record<string, unknown> | null | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Claude Code's identity file for a home: inside a moved folder, else beside the profile. */
export function claudeIdentityFile(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): string {
  const set = env.CLAUDE_CONFIG_DIR?.trim();
  return set !== undefined && set !== ''
    ? join(resolve(set), '.claude.json')
    : join(home, '.claude.json');
}
