/**
 * Words for identifiers: the one place where something a tool or the host
 * names by an id becomes something a person reads.
 *
 * A tool names its effort levels, permission modes and plan windows by ids
 * (`xhigh`, `acceptEdits`, `seven_day_deep`, `workspace-write`). An id is never
 * drawn. It passes through here first: what is known has an entry, checked
 * against the tool's own help or interface text, and anything else is split
 * into words and written in sentence case, so an unknown value still reads as
 * words and never as code.
 *
 * Each tool keeps its own vocabulary. The entries are per tool; a noun is
 * never swapped for another tool's, and a mode that stops asking never takes
 * the name of one that asks first. These words are not translated: they are
 * the tool's, written properly.
 */

import type { ControlOption, SessionControl } from './sessions';
import { CONNECTED_APP_PREFIX } from './tools.ts';

// ------------------------------------------------------------------ letters

/** Written in capitals wherever they stand. */
const ACRONYMS: Readonly<Record<string, string>> = {
  ai: 'AI',
  api: 'API',
  cli: 'CLI',
  cpu: 'CPU',
  css: 'CSS',
  glm: 'GLM',
  gpt: 'GPT',
  gpu: 'GPU',
  html: 'HTML',
  http: 'HTTP',
  https: 'HTTPS',
  id: 'ID',
  json: 'JSON',
  llm: 'LLM',
  mcp: 'MCP',
  os: 'OS',
  oss: 'OSS',
  pdf: 'PDF',
  pr: 'PR',
  sdk: 'SDK',
  ssh: 'SSH',
  ui: 'UI',
  url: 'URL',
};

/**
 * Names that keep their capital inside a sentence-case label: the tools and
 * services the app works with, key names, languages and days. The words guard
 * starts from the same list, so a label may hold these and no other
 * capitalized word after its first.
 */
export const PROPER_NAMES: readonly string[] = [
  // Tools, makers and services the app integrates with.
  'Android',
  'Antigravity',
  'ChatGPT',
  'Claude',
  'Codex',
  'Complot',
  'Cursor',
  'Discord',
  'Expo',
  'Gemini',
  'Geist',
  'Git',
  'GitHub',
  'Gmail',
  'Grok',
  'Inter',
  'Java',
  'Mica',
  'OpenCode',
  'Pi',
  'PowerShell',
  'Tailscale',
  'WebP',
  'WhatsApp',
  'Windows',
  // Keys.
  'Alt',
  'Ctrl',
  'Enter',
  'Esc',
  'Shift',
  'Tab',
  // Languages.
  'English',
  'Español',
  'Spanish',
  // Days and months.
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const PROPER_BY_LOWER: ReadonlyMap<string, string> = new Map(
  PROPER_NAMES.map((name) => [name.toLowerCase(), name]),
);

/** Names of two words: the second keeps its capital only after the first. */
export const PROPER_PAIRS: readonly (readonly [string, string])[] = [
  ['Claude', 'Code'],
  ['Expo', 'Go'],
];

function capitalize(word: string): string {
  return word === '' ? word : word.charAt(0).toUpperCase() + word.slice(1);
}

/** `acceptEdits`, `seven_day_deep`, `workspace-write` → their words, as written. */
export function splitIdentifier(id: string): string[] {
  return id
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter((word) => word !== '');
}

const SNAKE_OR_KEBAB = /^[A-Za-z][A-Za-z0-9]*(?:[_-][A-Za-z0-9]+)+$/;
const CAMEL = /^[a-z]+[a-z0-9]*(?:[A-Z][a-z0-9]*)+$/;
const LOWER_WORD = /^[a-z][a-z0-9]*$/;

/**
 * Whether a text is an identifier and not words: one token in snake_case,
 * kebab-case or camelCase, or a single all-lowercase word. A hyphenated
 * word that carries a capital or a digit (`Auto-review`, `GPT-5.3-Codex`,
 * `5-hour`) is a name, not an identifier.
 */
export function isIdentifier(text: string): boolean {
  if (/\s/.test(text)) return false;
  if (LOWER_WORD.test(text) || CAMEL.test(text)) return true;
  return SNAKE_OR_KEBAB.test(text) && (text.includes('_') || text === text.toLowerCase());
}

/** An identifier as words in sentence case: `seven_day_deep` → "Seven day deep". */
export function humanize(id: string): string {
  return splitIdentifier(id.trim())
    .map((word, index) => {
      const lower = word.toLowerCase();
      const acronym = ACRONYMS[lower];
      if (acronym !== undefined) return acronym;
      const proper = PROPER_BY_LOWER.get(lower);
      // A proper name is kept only where the id wrote it with its capital.
      if (proper !== undefined && word !== lower) return proper;
      return index === 0 ? capitalize(lower) : lower;
    })
    .join(' ');
}

/**
 * Anything that may be an id, ready to draw. An identifier becomes words;
 * words only get their first capital. Words stay as they are, so the function
 * can be applied twice.
 */
export function asWords(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return isIdentifier(trimmed) ? humanize(trimmed) : capitalize(trimmed);
}

function keepsCapital(word: string): boolean {
  const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (bare === '' || bare === 'I') return true;
  if (PROPER_BY_LOWER.has(bare.toLowerCase())) return true;
  // An acronym, a word with a digit, or a name with a capital inside it.
  if (/\d/.test(bare)) return true;
  if (bare.length > 1 && bare === bare.toUpperCase()) return true;
  return /^.+\p{Lu}/u.test(bare.replace(/-\p{Lu}/gu, '-'));
}

function lowerAfterHyphens(word: string): string {
  return word.replace(/-(\p{Lu})(?=\p{Ll})/gu, (_, letter: string) => `-${letter.toLowerCase()}`);
}

/**
 * A label a tool wrote With Every Word Capitalized, in sentence case:
 * "Reasoning Effort" → "Reasoning effort", "Always-Approve" → "Always-approve".
 * Acronyms, proper names and words with digits keep their capitals. Never
 * applied to a model's name, which is a proper name from its first letter to
 * its last.
 */
export function sentenceCase(text: string): string {
  let first = true;
  let afterStop = false;
  let previous = '';
  return text
    .trim()
    .split(/(\s+)/)
    .map((part) => {
      if (part === '' || /^\s+$/.test(part)) return part;
      const lead = first || afterStop;
      const paired = PROPER_PAIRS.some(([head, tail]) => head === previous && tail === part);
      first = false;
      afterStop = /[.!?]$/.test(part);
      previous = part;
      if (lead) return capitalize(lowerAfterHyphens(part));
      if (paired || keepsCapital(part)) return part;
      const lowered = lowerAfterHyphens(part);
      return lowered.charAt(0).toLowerCase() + lowered.slice(1);
    })
    .join('');
}

// ------------------------------------------------------------------- effort

/**
 * Effort levels. Every tool that has them uses these ids (their help lists
 * `low`, `medium`, `high`, `xhigh`, `max`); the noun above them stays each
 * tool's own (Effort, Reasoning effort, Variant). `xhigh` is written out as
 * the level it is: the tools describe it as "extra high", above high and
 * below the maximum.
 */
const EFFORTS: Readonly<Record<string, string>> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  extrahigh: 'Extra high',
  max: 'Max',
  default: 'Default',
};

const fold = (text: string): string => text.toLowerCase().replace(/[\s_-]+/g, '');

/** An effort level by its id, with the tool's own label as a second source. */
export function effortLabel(id: string, label?: string | null): string {
  const known = EFFORTS[fold(id)] ?? (label == null ? undefined : EFFORTS[fold(label)]);
  if (known !== undefined) return known;
  const given = label?.trim() ?? '';
  return given !== '' && given !== id ? sentenceCase(asWords(given)) : asWords(id);
}

// -------------------------------------------------------------------- modes

/**
 * What each tool calls the values of its access controls, by provider, by
 * control id, by value id. Checked against the installed tool: the source of
 * each entry is in docs/words.md. A value missing here still reads as words.
 */
const TOOL_WORDS: Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, string>>>>>
> = {
  claude: {
    permissionMode: {
      // Older versions list this mode as `default`; the tool's own title for it is the same.
      default: 'Manual',
      manual: 'Manual',
      acceptEdits: 'Accept edits',
      plan: 'Plan',
      auto: 'Auto',
      dontAsk: "Don't ask",
      bypassPermissions: 'Bypass permissions',
    },
  },
  codex: {
    approvalPolicy: {
      untrusted: 'Untrusted',
      'on-request': 'On request',
      'on-failure': 'On failure',
      never: 'Never',
    },
    sandbox: {
      'read-only': 'Read only',
      'workspace-write': 'Workspace write',
      'danger-full-access': 'Full access',
    },
  },
  grok: {
    permissionMode: {
      default: 'Default',
      ask: 'Ask',
      auto: 'Auto-review',
      'always-approve': 'Always approve',
    },
  },
  antigravity: {
    permissionMode: {
      'request-review': 'Request review',
      'accept-edits': 'Accept edits',
      auto: 'Auto',
      plan: 'Plan',
      'dangerously-skip-permissions': 'Dangerously skip permissions',
    },
  },
};

/** The tables above, for the words guard and the documentation. */
export function toolWords(): typeof TOOL_WORDS {
  return TOOL_WORDS;
}

/**
 * The value of an access control (a permission mode, an approval policy, a
 * sandbox) in the tool's own words. `label` is what the tool or its driver
 * gave: used when the value has no entry and the label is not just the id.
 */
export function modeLabel(
  providerId: string,
  controlId: string,
  valueId: string,
  label?: string | null,
): string {
  const known = TOOL_WORDS[providerId]?.[controlId]?.[valueId];
  if (known !== undefined) return known;
  const given = label?.trim() ?? '';
  return sentenceCase(asWords(given !== '' ? given : valueId));
}

// ------------------------------------------------------------------- models

const SMALL_NUMBER = /^\d{1,2}$/;
/** A size: `30b`, `1.5b`, `8x7b`, `400m`; and the active part of a mixture, `a3b`. */
const SIZE = /^(?:a|\d+(?:\.\d+)?x)?\d+(?:\.\d+)?[bkmt]$/i;
/** A version with its letter: `v4.1`, `v2`. */
const LETTERED_VERSION = /^v\d/i;
/** OpenAI's reasoning series is written in a small letter: `o3`, `o4`. */
const SMALL_SERIES = /^o\d/;

/** Words of a model's name that its makers write with capitals inside. */
const MODEL_WORDS: Readonly<Record<string, string>> = {
  deepseek: 'DeepSeek',
  mimo: 'MiMo',
  minimax: 'MiniMax',
  openai: 'OpenAI',
  subq: 'SubQ',
  vl: 'VL',
  xai: 'xAI',
};

function modelWord(token: string): string {
  const lower = token.toLowerCase();
  const known = ACRONYMS[lower] ?? MODEL_WORDS[lower];
  if (known !== undefined) return known;
  // A number stays exactly as written; only the letter of a size takes its capital.
  if (SIZE.test(token)) {
    return token.replace(/^a/i, 'A').replace(/[bkmt]$/i, (unit) => unit.toUpperCase());
  }
  if (LETTERED_VERSION.test(token)) return `V${token.slice(1)}`;
  if (SMALL_SERIES.test(token) || !/^\p{Ll}/u.test(token)) return token;
  return capitalize(token);
}

/**
 * A model's name written properly from what a tool gave when it gave no
 * display name (its id, or its name in small letters): words take a capital,
 * known acronyms and makers' words their own capitals, every number and
 * date stays exactly as written; only two small numbers in a row join with a
 * dot, the way their makers write a version. The provider in front of a slash
 * goes (the menus group by it).
 * `opencode/muse-ember-1.1-free` → "Muse Ember 1.1 Free",
 * `claude-haiku-4-5-20251001` → "Claude Haiku 4.5 20251001",
 * `gpt-5.3-codex` → "GPT-5.3-Codex" (its maker joins with hyphens).
 */
export function modelNameFromId(id: string): string {
  const bracket = /\[[^\]]*\]$/.exec(id)?.[0] ?? '';
  const bare = id.slice(0, id.length - bracket.length).trim();
  const tail = bare.slice(bare.lastIndexOf('/') + 1);
  const parts: string[] = [];
  for (const token of tail.split(/[\s_-]+/)) {
    if (token === '') continue;
    const previous = parts[parts.length - 1];
    if (SMALL_NUMBER.test(token) && previous !== undefined && SMALL_NUMBER.test(previous)) {
      parts[parts.length - 1] = `${previous}.${token}`;
      continue;
    }
    parts.push(modelWord(token));
  }
  const name = parts.join(parts[0] === 'GPT' ? '-' : ' ');
  return bracket === '' ? name : `${name} ${bracket}`;
}

/** A name the tool wrote for people: it has a capital, and it is not its id. */
function writtenName(id: string, given: string): boolean {
  return given !== id && /\p{Lu}/u.test(given) && !isIdentifier(given);
}

/**
 * A model as a person reads it: the tool's display name, untouched, when it
 * gave one; when all it gave was the id, or a name in small letters, that
 * text written properly by `modelNameFromId`.
 */
export function modelLabel(id: string, label?: string | null): string {
  const given = label?.trim() ?? '';
  if (given !== '' && writtenName(id, given)) return given;
  return modelNameFromId(given !== '' ? given : id);
}

// ----------------------------------------------------------------- controls

function optionLabel(providerId: string, control: SessionControl, option: ControlOption): string {
  if (control.role === 'model') return modelLabel(option.id, option.label);
  if (control.role === 'effort') return effortLabel(option.id, option.label);
  if (control.role === 'access') {
    return modeLabel(providerId, control.id, option.id, option.label);
  }
  // Any other control may hold proper names (an agent, a profile): only an id becomes words.
  return asWords(option.label.trim() !== '' ? option.label : option.id);
}

/**
 * A tool's controls, ready to draw: the noun in sentence case, every value in
 * the tool's words written properly. Ids, values, hints and risks are left
 * exactly as they were, and controls that are already presentable come back
 * unchanged, so the function can be applied at every boundary.
 */
export function presentControls(
  providerId: string,
  controls: readonly SessionControl[],
): SessionControl[] {
  return controls.map((control) => ({
    ...control,
    label: sentenceCase(asWords(control.label)),
    options: control.options.map((option) => ({
      ...option,
      label: optionLabel(providerId, control, option),
    })),
  }));
}

// ------------------------------------------------------------- plan windows

/** How long a plan window lasts, and what it is for, read from its id or the tool's label. */
export interface PlanWindowName {
  readonly span:
    | { readonly unit: 'minute' | 'hour' | 'day'; readonly count: number }
    | { readonly unit: 'daily' | 'weekly' | 'monthly' | 'annual' }
    | null;
  /** What the window is limited to (a model family), in words; `null` for the whole plan. */
  readonly scope: string | null;
  /** When nothing about its length could be read: the whole name, in words. */
  readonly plain: string;
  /**
   * What the window counts, when the tool says it counts something other than
   * plain usage: `credits` for a window the tool calls a credit limit (Codex
   * 0.172.0: "Monthly credit limit", "… of … credits used"). Absent otherwise.
   */
  readonly measure?: 'credits';
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fourteen: 14,
  fifteen: 15,
  thirty: 30,
};

type Span = NonNullable<PlanWindowName['span']>;

function spanOf(count: number, unit: string): Span | null {
  const base = unit.replace(/s$/, '');
  if (base === 'm' || base === 'min' || base === 'minute') return { unit: 'minute', count };
  if (base === 'h' || base === 'hr' || base === 'hour') {
    return count === 24 ? { unit: 'daily' } : { unit: 'hour', count };
  }
  if (base === 'd' || base === 'day') {
    if (count === 1) return { unit: 'daily' };
    if (count === 7) return { unit: 'weekly' };
    if (count >= 28 && count <= 31) return { unit: 'monthly' };
    return { unit: 'day', count };
  }
  if (base === 'w' || base === 'wk' || base === 'week') {
    return count === 1 ? { unit: 'weekly' } : { unit: 'day', count: count * 7 };
  }
  if (base === 'month') return count === 1 ? { unit: 'monthly' } : null;
  return null;
}

const NAMED_SPANS: Readonly<Record<string, Span>> = {
  hourly: { unit: 'hour', count: 1 },
  daily: { unit: 'daily' },
  weekly: { unit: 'weekly' },
  monthly: { unit: 'monthly' },
  annual: { unit: 'annual' },
  yearly: { unit: 'annual' },
};

function countOf(word: string): number | null {
  if (/^\d+$/.test(word)) return Number(word);
  return NUMBER_WORDS[word] ?? null;
}

/**
 * Reads a plan window's name. Tools send an id (`five_hour`,
 * `seven_day_opus`), a short label (`5h`, `Weekly`) or a label with what the
 * window is for in front (`<model> 5h`). The length becomes a span; whatever
 * else is there says what the window is limited to.
 */
export function planWindowName(window: {
  readonly id: string;
  readonly label: string;
}): PlanWindowName {
  const source = window.label.trim() !== '' ? window.label.trim() : window.id.trim();
  const words = isIdentifier(source) ? splitIdentifier(source) : source.split(/\s+/);
  let span: Span | null = null;
  let measure: PlanWindowName['measure'];
  const rest: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? '';
    const lower = word.toLowerCase();
    // "credit limit", "credits": what the window counts, not what it is limited to.
    if (lower === 'credit' || lower === 'credits') {
      measure = 'credits';
      continue;
    }
    if (span === null) {
      const named = NAMED_SPANS[lower];
      if (named !== undefined) {
        span = named;
        continue;
      }
      // "5h", "30m", "7d", "5-hour".
      const joined = /^(\d+)-?([a-z]+)$/.exec(lower);
      const fromJoined = joined ? spanOf(Number(joined[1]), joined[2] ?? '') : null;
      if (fromJoined !== null) {
        span = fromJoined;
        continue;
      }
      // "five hour", "7 day".
      const count = countOf(lower);
      const next = words[index + 1]?.toLowerCase();
      const fromPair = count !== null && next !== undefined ? spanOf(count, next) : null;
      if (fromPair !== null) {
        span = fromPair;
        index += 1;
        continue;
      }
    }
    // "limit" and "window" say nothing the row does not already say.
    if (lower !== 'limit' && lower !== 'window') rest.push(word);
  }
  const scope = rest.length === 0 ? null : asWords(rest.join(isIdentifier(source) ? '_' : ' '));
  const name = { span, scope: span === null ? null : scope, plain: asWords(source) };
  return measure === undefined || span === null ? name : { ...name, measure };
}

// -------------------------------------------------------------------- plans

/**
 * A plan's name as the screen shows it. A tool that names the plan (`Pro`,
 * `X Premium`, `Claude Max`) keeps its name; one that sends an id (Codex's
 * `free`, `edu_plus`) is written as words, so no plan reaches the screen as a
 * raw lowercase id. `known` holds a tool's own names for its ids, when the
 * installed tool has them.
 */
export function planName(plan: string, known: Readonly<Record<string, string>> = {}): string {
  const trimmed = plan.trim();
  if (trimmed === '') return '';
  const own = known[trimmed] ?? known[trimmed.toLowerCase()];
  if (own !== undefined) return own;
  return isIdentifier(trimmed) ? humanize(trimmed) : trimmed;
}

/**
 * A line that something else follows on the same row ("… · Resets 4:10 pm"): one sentence loses
 * its final period, two or more keep theirs. The text is a tool's own message, so nothing else
 * in it changes.
 */
export function withoutFinalPeriod(text: string): string {
  const line = text.trimEnd();
  if (!line.endsWith('.') || line.endsWith('..')) return line;
  const body = line.slice(0, -1);
  const sentences = body.split(' ').filter((word) => {
    const last = word.at(-1);
    return last === '.' || last === '?' || last === '!';
  });
  return sentences.length > 0 ? line : body;
}

/** `server.action`, the way a tool server's action is named when it is not `mcp__server__action`. */
const SERVER_ACTION = /^([A-Za-z][A-Za-z0-9_-]*)[.]([A-Za-z][A-Za-z0-9_-]*)$/;

/** The server and the action of a tool server's action name, or null for any other name. */
function serverAction(name: string): readonly [string, string] | null {
  const parts = name.split('__');
  if (parts.length >= 3 && parts[0] === 'mcp') return [parts[1] ?? '', parts.slice(2).join('_')];
  const dotted = SERVER_ACTION.exec(name);
  return dotted === null ? null : [dotted[1] ?? '', dotted[2] ?? ''];
}

/**
 * Whether what a step row would draw after its name only repeats the action the name already
 * says (`files.read_text` with the target "read_text"): such a target is not drawn.
 */
export function repeatsAction(name: string, target: string): boolean {
  const key = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const said = key(target);
  if (said === '') return false;
  const trimmed = name.trim();
  return said === key(trimmed) || said === key(serverAction(trimmed)?.[1] ?? trimmed);
}

/**
 * The name of an action as a step row draws it. A tool's own names stay as it writes them
 * ("Read", "WebFetch"); an id becomes words (`browser_open` → "Browser open"), and an action of a
 * tool server names the server first (`mcp__files__read_text` and `files.read_text` → "Files: read text").
 */
export function actionName(name: string): string {
  const trimmed = name.trim();
  const pair = serverAction(trimmed);
  if (pair !== null) {
    // A connected app's server is named by the app, without the prefix that keeps it apart.
    const server = humanize(
      pair[0].startsWith(CONNECTED_APP_PREFIX)
        ? pair[0].slice(CONNECTED_APP_PREFIX.length)
        : pair[0],
    );
    const action = humanize(pair[1]);
    if (server !== '' && action !== '') {
      return `${server}: ${action.charAt(0).toLowerCase()}${action.slice(1)}`;
    }
  }
  return asWords(trimmed);
}

// ------------------------------------------------------------------- glyphs

/**
 * What a value of an access control does to asking. A menu row is a glyph and
 * one short label: the label stays the tool's own word, and the glyph says
 * which of these the value is. A value that is none of them has no glyph.
 *
 * `asks` before it acts · `edits` files without asking · `plans` and changes
 * nothing · `decides` by itself when to ask · `never` asks.
 */
export type AskingKind = 'asks' | 'edits' | 'plans' | 'decides' | 'never';

/**
 * By provider, by control id, by value id: read from what each tool says the
 * value does (its `--help` and its interface text, docs/words.md). Left out on
 * purpose: Claude Code's `dontAsk` (it refuses what was not allowed beforehand:
 * it neither asks nor acts), Codex's `on-failure` (it asks only after a
 * sandboxed command fails) and the sandbox values that keep a limit (a sandbox
 * says what can be reached, not when the tool asks).
 */
const ASKING: Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, AskingKind>>>>>
> = {
  claude: {
    permissionMode: {
      default: 'asks',
      manual: 'asks',
      acceptEdits: 'edits',
      plan: 'plans',
      auto: 'decides',
      bypassPermissions: 'never',
    },
  },
  codex: {
    approvalPolicy: {
      untrusted: 'asks',
      'on-request': 'decides',
      never: 'never',
    },
  },
  grok: {
    permissionMode: {
      default: 'asks',
      ask: 'asks',
      auto: 'decides',
      'always-approve': 'never',
    },
  },
  antigravity: {
    permissionMode: {
      'request-review': 'asks',
      'accept-edits': 'edits',
      auto: 'decides',
      plan: 'plans',
      'dangerously-skip-permissions': 'never',
    },
  },
  opencode: {
    permissionMode: {
      ask: 'asks',
    },
  },
  cursor: {
    permissionMode: {
      ask: 'asks',
    },
  },
  demo: {
    access: {
      ask: 'asks',
      edits: 'edits',
      'never-ask': 'never',
    },
  },
};

/**
 * What a value of an access control does to asking, or `null` when it is none
 * of the five. A value the tool marks `unrestricted` never asks, whatever the
 * tool calls it: that is what the mark means, and it wins over the table.
 */
export function askingOf(
  providerId: string,
  controlId: string,
  valueId: string,
  risk?: ControlOption['risk'],
): AskingKind | null {
  if (risk === 'unrestricted') return 'never';
  const known = ASKING[providerId]?.[controlId]?.[valueId] ?? null;
  // A value the tool does not mark as the one without limits is never drawn as it.
  return known === 'never' && risk !== undefined ? null : known;
}

/** The glyphs a value can take: names of the app's one icon set. */
export type ValueGlyph = 'hand' | 'pencil' | 'list-checks' | 'sparkles' | 'zap';

const ASKING_GLYPH: Readonly<Record<AskingKind, ValueGlyph>> = {
  asks: 'hand',
  edits: 'pencil',
  plans: 'list-checks',
  decides: 'sparkles',
  never: 'zap',
};

/**
 * The glyph of each value of a control, by value id; a value that has none is
 * not in the map. Only an access control has any: what each value does to
 * asking. An effort level does nothing to asking, and a model is told apart by
 * its name: their rows are words alone.
 */
export function valueGlyphs(
  providerId: string,
  control: SessionControl,
): ReadonlyMap<string, ValueGlyph> {
  const glyphs = new Map<string, ValueGlyph>();
  if (control.role !== 'access') return glyphs;
  for (const option of control.options) {
    const kind = askingOf(providerId, control.id, option.id, option.risk);
    if (kind !== null) glyphs.set(option.id, ASKING_GLYPH[kind]);
  }
  return glyphs;
}

// ------------------------------------------------------------------ requests

/**
 * The app's verbs for the choices of a request, each with its past tense, in
 * both languages; a longer verb stands before the one it starts with.
 */
const CHOICE_VERBS: readonly (readonly [verb: string, past: string])[] = [
  ['Always allow', 'Always allowed'],
  ['Always block', 'Always blocked'],
  ['Allow and switch to', 'Allowed and switched to'],
  ['Allow', 'Allowed'],
  ['Deny and stop', 'Denied and stopped'],
  ['Deny', 'Denied'],
  ['Cancel', 'Cancelled'],
  ['Start', 'Started'],
  ['Keep planning', 'Kept planning'],
  ['Not now', 'Left for later'],
  ['Permitir siempre', 'Permitido siempre'],
  ['Bloquear siempre', 'Bloqueado siempre'],
  ['Permitir y cambiar a', 'Permitido y cambiado a'],
  ['Permitir', 'Permitido'],
  ['Denegar y detener', 'Denegado y detenido'],
  ['Denegar', 'Denegado'],
  ['Cancelar', 'Cancelado'],
  ['Empezar', 'Empezado'],
  ['Seguir planificando', 'Se siguió planificando'],
  ['Ahora no', 'Dejado para después'],
];

/**
 * A choice once it was taken: its verb in the past tense, the rest as it was
 * written ("Allow for this session" → "Allowed for this session"), in the
 * language the choice was written in. `null` for a label that does not start
 * with one of the app's verbs: a tool's own sentence, which is never reworded.
 */
export function settledChoice(label: string): string | null {
  const text = label.trim();
  for (const [verb, past] of CHOICE_VERBS) {
    if (text === verb) return past;
    if (text.startsWith(`${verb} `)) return `${past}${text.slice(verb.length)}`;
  }
  return null;
}

// ---------------------------------------------------------------- approvals

/**
 * Verbs a tool's action name may start with: such an action reads as what
 * the app will do ("Let Fastmail send mail?"); any other reads as a name.
 */
const ACTION_VERBS = new Set([
  'add',
  'append',
  'archive',
  'assign',
  'book',
  'cancel',
  'clear',
  'close',
  'comment',
  'copy',
  'create',
  'delete',
  'draft',
  'edit',
  'empty',
  'forward',
  'invite',
  'label',
  'mark',
  'merge',
  'move',
  'open',
  'pay',
  'post',
  'publish',
  'purge',
  'remove',
  'rename',
  'reply',
  'run',
  'save',
  'schedule',
  'send',
  'set',
  'share',
  'star',
  'submit',
  'trash',
  'unsubscribe',
  'update',
  'upload',
  'write',
]);

/**
 * A connected app's action as words: `send_mail` → "send mail", with whether
 * it starts with a verb (then it reads after "Let <app> …"). The words stay
 * the app's own: they are not translated.
 */
export function appAction(tool: string): { readonly words: string; readonly verb: boolean } {
  const first = splitIdentifier(tool)[0]?.toLowerCase() ?? '';
  return { words: lowerFirst(humanize(tool)), verb: ACTION_VERBS.has(first) };
}

/**
 * An app's action in Spanish, for a Spanish screen: a verb and at most one noun, each one the
 * table knows (`send_mail` → "enviar correo"). Anything else stays the app's own words, quoted,
 * rather than being guessed.
 */
const ES_VERBS: Readonly<Record<string, string>> = {
  add: 'agregar',
  archive: 'archivar',
  assign: 'asignar',
  book: 'reservar',
  cancel: 'cancelar',
  close: 'cerrar',
  comment: 'comentar',
  copy: 'copiar',
  create: 'crear',
  delete: 'eliminar',
  draft: 'redactar',
  edit: 'editar',
  forward: 'reenviar',
  fulfil: 'preparar',
  fulfill: 'preparar',
  invite: 'invitar',
  label: 'etiquetar',
  mark: 'marcar',
  move: 'mover',
  open: 'abrir',
  pay: 'pagar',
  post: 'publicar',
  publish: 'publicar',
  remove: 'quitar',
  reply: 'responder',
  run: 'ejecutar',
  save: 'guardar',
  schedule: 'programar',
  send: 'enviar',
  set: 'fijar',
  share: 'compartir',
  submit: 'enviar',
  trash: 'enviar a la papelera',
  update: 'actualizar',
  upload: 'subir',
  write: 'escribir',
};
const ES_NOUNS: Readonly<Record<string, string>> = {
  comment: 'un comentario',
  contact: 'un contacto',
  document: 'un documento',
  draft: 'un borrador',
  email: 'correo',
  emails: 'correos',
  event: 'un evento',
  file: 'un archivo',
  invoice: 'una factura',
  issue: 'una incidencia',
  mail: 'correo',
  meeting: 'una reunión',
  message: 'un mensaje',
  messages: 'mensajes',
  note: 'una nota',
  order: 'un pedido',
  page: 'una página',
  payment: 'un pago',
  price: 'un precio',
  product: 'un producto',
  project: 'un proyecto',
  reply: 'una respuesta',
  stock: 'el inventario',
  task: 'una tarea',
  tasks: 'tareas',
};

/** An app's action in Spanish words, or `null` when any word of it is not in the tables. */
export function appActionSpanish(tool: string): string | null {
  const words = splitIdentifier(tool).map((word) => word.toLowerCase());
  const verb = ES_VERBS[words[0] ?? ''];
  if (verb === undefined || words.length > 2) return null;
  if (words.length === 1) return verb;
  const noun = ES_NOUNS[words[1] ?? ''];
  return noun === undefined ? null : `${verb} ${noun}`;
}

/**
 * A connected app's step as a Spanish screen names it ("Fastmail: enviar correo"), or `null`
 * when the call is not a connected app's or its action is not in the tables.
 */
export function appStepSpanish(name: string): string | null {
  const pair = serverAction(name.trim());
  if (pair === null || !pair[0].startsWith(CONNECTED_APP_PREFIX)) return null;
  const action = appActionSpanish(pair[1]);
  const server = humanize(pair[0].slice(CONNECTED_APP_PREFIX.length));
  return action === null || server === '' ? null : `${server}: ${action}`;
}

/** Argument names in Spanish, for the labelled lines of an approval on a Spanish screen. */
const ES_ARGUMENTS: Readonly<Record<string, string>> = {
  amount: 'Importe',
  assignee: 'Responsable',
  attachments: 'Adjuntos',
  attendees: 'Asistentes',
  bcc: 'CCO',
  body: 'Mensaje',
  cc: 'CC',
  comment: 'Comentario',
  content: 'Contenido',
  currency: 'Moneda',
  customer: 'Cliente',
  date: 'Fecha',
  description: 'Descripción',
  due: 'Vencimiento',
  email: 'Correo',
  end: 'Fin',
  folder: 'Carpeta',
  from: 'De',
  html_body: 'Mensaje en HTML',
  label: 'Etiqueta',
  labels: 'Etiquetas',
  location: 'Lugar',
  message: 'Mensaje',
  name: 'Nombre',
  note: 'Nota',
  notes: 'Notas',
  priority: 'Prioridad',
  project: 'Proyecto',
  query: 'Búsqueda',
  reply_to: 'Responder a',
  start: 'Inicio',
  status: 'Estado',
  subject: 'Asunto',
  text: 'Texto',
  title: 'Título',
  to: 'Para',
};

/** An argument's name as a Spanish screen labels it; one not in the table stays in words. */
export function argumentLabelSpanish(key: string): string {
  const joined = splitIdentifier(key)
    .map((word) => word.toLowerCase())
    .join('_');
  return ES_ARGUMENTS[joined] ?? humanize(key);
}

/** Words that stand inside a sentence: the first loses its capital unless it is an acronym. */
function lowerFirst(words: string): string {
  return /^\p{Lu}\p{Ll}/u.test(words) || /^\p{Lu}$/u.test(words)
    ? words.charAt(0).toLowerCase() + words.slice(1)
    : words;
}

/** One argument of an action, as the approval card shows it: its name in words, its value as text. */
export interface ArgumentLine {
  readonly label: string;
  readonly value: string;
}

const ARGUMENT_LINES = 24;
const ARGUMENT_VALUE_LIMIT = 64 * 1024;

function inlineValue(value: unknown, words: { yes: string; no: string }): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? words.yes : words.no;
  if (Array.isArray(value)) {
    return value
      .map((item) => inlineValue(item, words))
      .filter((text) => text !== '')
      .join(', ');
  }
  if (typeof value === 'object') {
    // An address book entry and the like: its values, in order, on one line.
    return Object.values(value as Record<string, unknown>)
      .map((item) => inlineValue(item, words))
      .filter((text) => text !== '')
      .join(' · ');
  }
  return '';
}

/**
 * An action's arguments as labelled lines, never as code: each name in
 * words ("To", "Subject", "HTML body"), each value as text (a list joined, a
 * yes or a no, an object one level down as lines of its own). A value too
 * long is cut; `hidden` counts the lines left out past the last one shown.
 */
export function argumentLines(
  input: unknown,
  words: { readonly yes: string; readonly no: string },
  labelOf: (key: string) => string = humanize,
): { readonly lines: readonly ArgumentLine[]; readonly hidden: number } {
  const all: ArgumentLine[] = [];
  const add = (label: string, value: string): void => {
    if (value === '') return;
    const cut =
      value.length > ARGUMENT_VALUE_LIMIT ? `${value.slice(0, ARGUMENT_VALUE_LIMIT)}…` : value;
    all.push({ label, value: cut });
  };
  if (input === null || input === undefined) return { lines: [], hidden: 0 };
  if (typeof input !== 'object' || Array.isArray(input)) {
    add('', inlineValue(input, words));
  } else {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      const label = labelOf(key);
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        for (const [inner, nested] of Object.entries(value as Record<string, unknown>)) {
          add(`${label} · ${lowerFirst(labelOf(inner))}`, inlineValue(nested, words));
        }
      } else {
        add(label, inlineValue(value, words));
      }
    }
  }
  return {
    lines: all.slice(0, ARGUMENT_LINES),
    hidden: Math.max(0, all.length - ARGUMENT_LINES),
  };
}
