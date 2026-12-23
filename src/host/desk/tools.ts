import { randomBytes, randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import type { DeskToolId } from '../../shared/desk';
import type { ProviderId } from '../../shared/sessions';

/**
 * How each coding tool is opened in a terminal and what its window title says. What an installed
 * version accepts is asked of it (`help.ts`), never assumed: every switch below is passed only
 * where the tool's own help lists it.
 *
 * Measured on 2026-12-22 on this computer, each tool in a home of its own and with a stand-in for
 * the model (no turn of a real one): Claude Code 2.1.356, Codex 0.179.0, Antigravity 1.6.2, OpenCode
 * 2.6.7, Grok 1.0.116. Cursor 2026.12.15 opens no conversation without a sign-in: what is said of
 * it here is read from its program. Pi 1.11.0 is not installed here: read from its documentation.
 */

/** What a title says of the program: its conversation's name, and its state when it tells one. */
export interface TitleReading {
  readonly name: string | null;
  readonly state: 'working' | 'needs' | 'idle' | null;
}

export interface Launch {
  readonly args: readonly string[];
  /** The conversation this start is in from now on; null: the tool gives its own id later. */
  readonly conversation: string | null;
}

export interface DeskToolSpec {
  readonly id: DeskToolId;
  /** The product's name, as its maker writes it. */
  readonly name: string;
  /** The same tool in the sessions domain; null: it is only known here. */
  readonly provider: ProviderId | null;
  /** The maker's own line that installs it in PowerShell; null when it cannot be run here. */
  install(have: { readonly npm: boolean }): string | null;
  /** The tool's own switches for its updater: an update is the person's to start. */
  readonly env: Readonly<Record<string, string>>;
  /** The arguments for a new conversation (`resume` null) or for going on with one. */
  launch(help: string, resume: string | null): Launch;
  /** Reads a window title. `folder`: where it works, which some titles end with. */
  title(raw: string, folder: string): TitleReading;
  /** The conversation the tool's own resume command names (a line it printed, or its words). */
  resumeId(words: string): string | null;
  /** It reports the end of a turn as such; else a turn that stops has ended. */
  readonly saysDone: boolean;
  /** Its conversation's name comes with its status reports, not in the window's title. */
  readonly namedByStatus?: boolean;
  /**
   * Brought back in the middle of its work it may go on with it by itself (Codex and a goal it was
   * given): then it waits for the person's press, so nothing is spent that nobody asked for.
   */
  readonly goesOn?: boolean;
  /** Its conversation goes on in a chat thread and back, by the same id. */
  readonly chats: boolean;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Whether a help text lists a switch, as a word of its own. */
export function lists(help: string, name: string): boolean {
  return help.split(/[\s,=<[\]]+/).includes(name);
}

const switchIf = (help: string, name: string): readonly string[] =>
  lists(help, name) ? [name] : [];

/** Frames of the signs of work the tools turn in their titles: braille, quarter circles, a glass. */
const SPINNER = /[\u2801-\u28ff\u25d0-\u25d7\u25dc-\u25df\u25f4-\u25f7\u23f3]/u;
const SPINNERS = new RegExp(SPINNER.source, 'gu');
/** Stars and dots a title opens with. */
const DECORATION = /^[✳✶✻✽✢⏺●·•*]+\s+/u;
const MAX_NAME = 160;

/** A title without its glyphs, on one line; null when it is one of the tool's own names. */
export function cleanName(raw: string, own: readonly string[]): string | null {
  const text = raw.replace(SPINNERS, ' ').replace(/\s+/g, ' ').trim().replace(DECORATION, '');
  if (text === '' || own.some((name) => name.toLowerCase() === text.toLowerCase())) return null;
  return text.length > MAX_NAME ? `${text.slice(0, MAX_NAME - 1)}…` : text;
}

const first = (pattern: RegExp, text: string): string | null => pattern.exec(text)?.[1] ?? null;

const NPM_CODEX = 'npm install -g @openai/codex';

/** An id as OpenCode makes its own: it sorts its sessions by it, the newest first. */
export function openCodeId(now: number = Date.now()): string {
  const stamp = ~(BigInt(now) * 0x1000n + 1n) & 0xffffffffffffn;
  const letters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const tail = [...randomBytes(14)].map((byte) => letters[byte % 62]).join('');
  return `ses_${stamp.toString(16).padStart(12, '0')}${tail}`;
}

const claude: DeskToolSpec = {
  id: 'claude',
  name: 'Claude Code',
  provider: 'claude',
  install: () => 'irm https://claude.ai/install.ps1 | iex',
  env: { DISABLE_AUTOUPDATER: '1' },
  launch(help, resume) {
    if (resume !== null) return { args: ['--resume', resume], conversation: resume };
    if (!lists(help, '--session-id')) return { args: [], conversation: null };
    const id = randomUUID();
    return { args: ['--session-id', id], conversation: id };
  },
  // `◐ topic` in a turn, `✳ topic` out of one, a question of its own included.
  title(raw) {
    const name = cleanName(raw, ['claude', 'claude code']);
    if (SPINNER.test(raw)) return { name, state: 'working' };
    return { name, state: raw.startsWith('✳') ? 'idle' : null };
  },
  resumeId: (words) => first(new RegExp(`\\bclaude\\b.*--resume\\s+(${UUID})`, 'i'), words),
  saysDone: true,
  chats: true,
};

const codex: DeskToolSpec = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex',
  install: ({ npm }) => (npm ? NPM_CODEX : 'irm https://chatgpt.com/codex/install.ps1 | iex'),
  env: {},
  launch(help, resume) {
    // Its shared server has no console of its own: every program it starts opens a window on the
    // person's screen, and it goes on after the terminal is closed.
    const alone = switchIf(help, '--no-daemon');
    if (resume !== null) return { args: ['resume', resume, ...alone], conversation: resume };
    return { args: alone, conversation: null };
  },
  // `⠹ topic | folder`, `topic | folder`, `[ ! ] Action Required | topic | folder`.
  title(raw, folder) {
    const parts = raw.split(' | ').map((part) => part.trim());
    const needs = /^\[ [!.] \] Action Required$/i.test(parts[0] ?? '');
    if (needs) parts.shift();
    const last = (parts.at(-1) ?? '').replace(SPINNERS, '').trim().toLowerCase();
    const own = basename(folder).toLowerCase();
    if (last === own || (/(…|\.\.\.)$/.test(last) && own.startsWith(last.replace(/[….]+$/, '')))) {
      parts.pop();
    }
    const name = cleanName(parts.join(' | '), ['codex']);
    if (needs) return { name, state: 'needs' };
    return { name, state: SPINNER.test(raw) ? 'working' : 'idle' };
  },
  resumeId: (words) => first(new RegExp(`\\bcodex resume (${UUID})`, 'i'), words),
  saysDone: true,
  goesOn: true,
  chats: true,
};

const antigravity: DeskToolSpec = {
  id: 'antigravity',
  name: 'Antigravity',
  provider: 'antigravity',
  install: () => 'irm https://antigravity.google/cli/install.ps1 | iex',
  // Its updater opens a console window of its own; only this very word stops it.
  env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  launch(help, resume) {
    // Its shared server would go on after the terminal is closed.
    const alone = switchIf(help, '--no-server');
    if (resume !== null)
      return { args: [...alone, '--conversation', resume], conversation: resume };
    return { args: alone, conversation: null };
  },
  title: () => ({ name: null, state: null }),
  resumeId: (words) => first(new RegExp(`--conversation[= ](${UUID})`, 'i'), words),
  saysDone: true,
  namedByStatus: true,
  chats: true,
};

const opencode: DeskToolSpec = {
  id: 'opencode',
  name: 'OpenCode',
  provider: 'opencode',
  install: ({ npm }) => (npm ? 'npm install -g @opencode/cli' : null),
  env: { OPENCODE_DISABLE_AUTOUPDATE: 'true' },
  launch(help, resume) {
    // Without it, a service it leaves running answers for every terminal.
    const alone = switchIf(help, '--standalone');
    if (resume !== null) return { args: [...alone, '--session', resume], conversation: resume };
    // "Session ID to continue, or to create if it does not exist".
    if (!/--session\b[^\n]*\bcreate\b/i.test(help)) return { args: alone, conversation: null };
    const id = openCodeId();
    return { args: [...alone, '--session', id], conversation: id };
  },
  // `OC | topic`; `OpenCode` before there is one. A new one is first called by its date.
  title(raw) {
    const topic = first(/^OC \| (.+)$/, raw);
    if (topic === null || /^New session - \d{4}-/.test(topic)) return { name: null, state: null };
    return { name: cleanName(topic, ['opencode']), state: null };
  },
  resumeId: (words) => first(/\bopencode\s+(?:-s|--session)\s+(ses_[A-Za-z0-9]{10,64})/, words),
  saysDone: false,
  chats: true,
};

/** Cursor's own words for its state, with the person's status indicators on (they are off by default). */
const CURSOR_STATUS =
  / - (?:\S+ )?(Working [·.]{3}|Working|Planning|Running shell command|Reconnecting|Loading conversation|Moving to cloud|Queued|Waiting for you|Waiting for confirmation|Reviewing changes|Ready)$/u;

const cursor: DeskToolSpec = {
  id: 'cursor',
  name: 'Cursor',
  provider: 'cursor',
  install: () => "irm 'https://cursor.com/install?win32=true' | iex",
  env: { CURSOR_INVOKED_AS: 'agent' },
  launch(help, resume) {
    if (resume !== null) return { args: ['--resume', resume], conversation: resume };
    // An option its help hides: `help.ts` finds it in the installed program's own text.
    if (!lists(help, '--new-session-id')) return { args: [], conversation: null };
    const id = randomUUID();
    return { args: ['--new-session-id', id], conversation: id };
  },
  title(raw) {
    const status = CURSOR_STATUS.exec(raw);
    const name = cleanName(status === null ? raw : raw.slice(0, status.index), [
      'cursor agent',
      'new agent',
    ]);
    const said = status?.[1];
    if (said === undefined) return { name, state: null };
    if (said.startsWith('Waiting')) return { name, state: 'needs' };
    return { name, state: said === 'Ready' || said === 'Reviewing changes' ? 'idle' : 'working' };
  },
  resumeId: (words) => first(new RegExp(`--resume[= ](${UUID})`, 'i'), words),
  saysDone: false,
  // Its terminal's conversations and the ones it holds with other programs are kept apart.
  chats: false,
};

/** `| - Waiting for response… - topic - grok`: a turning bar, what it does, the topic, itself. */
const GROK_WORK = /^[|/\\-] - /;

const grok: DeskToolSpec = {
  id: 'grok',
  name: 'Grok',
  provider: 'grok',
  install: () => 'irm https://x.ai/cli/install.ps1 | iex',
  env: { GROK_DISABLE_AUTOUPDATER: '1' },
  launch(help, resume) {
    if (resume !== null) return { args: ['--resume', resume], conversation: resume };
    if (!lists(help, '--session-id')) return { args: [], conversation: null };
    const id = randomUUID();
    return { args: ['--session-id', id], conversation: id };
  },
  title(raw) {
    const asks = raw.startsWith('! Action required - ');
    let rest = asks ? raw.slice('! Action required - '.length) : raw;
    // Earlier versions turn a braille sign in place of the bar.
    const works = GROK_WORK.test(rest) || (SPINNER.test(rest) && / - /.test(rest));
    let doing = '';
    if (works) {
      rest = rest.slice(rest.indexOf(' - ') + 3);
      const dots = rest.indexOf('… - ');
      const end = dots === -1 ? rest.indexOf(' - ') : dots + 1;
      doing = end === -1 ? rest : rest.slice(0, end);
      rest = end === -1 ? '' : rest.slice(end + 3);
    }
    const name = cleanName(rest.replace(/(^| - )grok$/i, ''), ['grok']);
    if (asks || doing.startsWith('Waiting for answers')) return { name, state: 'needs' };
    return { name, state: works ? 'working' : 'idle' };
  },
  resumeId: (words) => first(new RegExp(`\\bgrok\\b.*--resume\\s+(${UUID})`, 'i'), words),
  saysDone: false,
  chats: true,
};

const pi: DeskToolSpec = {
  id: 'pi',
  name: 'Pi',
  provider: null,
  install: () => 'irm https://pi.dev/install.ps1 | iex',
  env: {},
  launch(help, resume) {
    if (resume !== null) return { args: ['--session', resume], conversation: resume };
    if (!lists(help, '--session-id')) return { args: [], conversation: null };
    const id = randomUUID();
    return { args: ['--session-id', id], conversation: id };
  },
  // `π - topic - folder`, or `π - folder`.
  title(raw, folder) {
    const own = ` - ${basename(folder)}`;
    const rest = raw.startsWith('π') ? raw.slice(1) : null;
    if (rest?.endsWith(own) !== true) return { name: null, state: null };
    return {
      name: cleanName(rest.slice(0, -own.length).replace(/^ - /, ''), ['pi']),
      state: null,
    };
  },
  resumeId: (words) => first(new RegExp(`--session\\s+(${UUID})`, 'i'), words),
  saysDone: true,
  chats: false,
};

export const TOOL_SPECS: Readonly<Record<DeskToolId, DeskToolSpec>> = {
  claude,
  codex,
  antigravity,
  opencode,
  cursor,
  grok,
  pi,
};

/** A program as the terminal starts it: the file, and what goes before the tool's own arguments. */
export interface ToolProgram {
  readonly file: string;
  readonly before: readonly string[];
  /** What the tool's own launcher would add to the environment. */
  readonly env?: Readonly<Record<string, string>>;
}

/** The program of a tool from the path its driver found. */
export function programAt(id: DeskToolId, path: string): ToolProgram {
  // Cursor is a Node program: the version's own `node.exe` on the `index.js` beside it.
  if (id === 'cursor') {
    return { file: path, before: [join(dirname(path), 'index.js'), '--disable-auto-update'] };
  }
  // The native program inside npm's package, started without npm's launcher.
  if (id === 'codex' && /[\\/]node_modules[\\/]/i.test(path)) {
    return { file: path, before: [], env: { CODEX_MANAGED_BY_NPM: '1' } };
  }
  return { file: path, before: [] };
}

/**
 * Cursor's screen, when its title says nothing (its status indicators are off by default). Read
 * from its program's own text, not seen on a screen here: the box says `ctrl+c to stop` during a
 * turn, and every approval lists `Skip (esc or n)` under a choice that ends in `(y)`.
 */
export function cursorScreen(rows: readonly string[]): 'working' | 'needs' | 'idle' | null {
  const shown = rows.map((row) => row.trim()).filter((row) => row !== '');
  if (shown.length === 0) return null;
  const low = shown.slice(-16);
  const skip = low.findIndex((row) => /\bSkip\b.*\(esc or n\)$/.test(row));
  if (skip > 0 && low.slice(0, skip).some((row) => /\(y\)$/.test(row))) return 'needs';
  return low.some((row) => /\bctrl\+c to stop\b/.test(row)) ? 'working' : 'idle';
}
