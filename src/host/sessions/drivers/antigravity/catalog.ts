/**
 * What Antigravity can run, read from its own commands before any session
 * exists. `agy models` lists one line per model and effort (`<id>` TAB
 * `<name> (<Effort>)`), and `agy --help` lists the flags this version takes:
 * the execution modes, the effort levels, the stream format and resuming by
 * conversation id are all detected there, never assumed.
 */

export interface AgyModel {
  /** The exact id `--model` takes, effort included (`<family>-<effort>`). */
  readonly id: string;
  /** The exact name Antigravity prints. */
  readonly label: string;
  /** The id without its effort, or the whole id when it has none. */
  readonly family: string;
  /** The name without its effort, as printed. */
  readonly familyLabel: string;
  /** The effort as the id spells it (`xhigh`), or null. */
  readonly effort: string | null;
  /** The effort as the name prints it (`XHigh`), or null. */
  readonly effortLabel: string | null;
}

export interface AgyFeatures {
  readonly version: string | null;
  /** `--mode` values, as the help lists them. */
  readonly modes: readonly string[];
  /** `--effort` values, as the help lists them, in its order. */
  readonly efforts: readonly string[];
  /** `--input-format stream-json`: one process for many turns. */
  readonly streamJson: boolean;
  /** `--conversation <id>`: resume a conversation. */
  readonly conversation: boolean;
  readonly addDir: boolean;
  /** `--dangerously-skip-permissions`, with the help's own description of it. */
  readonly skipPermissions: string | null;
  /** The `usage` subcommand (1.5.22 and later): the account's quota, without a turn. */
  readonly usage: boolean;
  /** The `login` subcommand (1.5.30: `--status` exits 0 when signed in, 1 otherwise). */
  readonly login?: boolean;
}

export interface ModelFamily {
  readonly id: string;
  readonly label: string;
  /** The efforts this model offers, in the help's order. */
  readonly efforts: readonly {
    readonly id: string;
    readonly label: string;
    readonly model: string;
  }[];
  /** The effort Antigravity lists first for this model. */
  readonly firstEffort: string | null;
}

const NAMED_EFFORT = /^(.*\S)\s*\(([^()]+)\)\s*$/;

/** Parses `agy models`. Lines without an id and a name (progress lines) are skipped. */
export function parseModels(output: string): AgyModel[] {
  const models: AgyModel[] = [];
  for (const raw of output.replace(/\r/g, '').split('\n')) {
    const tab = raw.indexOf('\t');
    if (tab <= 0) continue;
    const id = raw.slice(0, tab).trim();
    const label = raw.slice(tab + 1).trim();
    if (!/^\S+$/.test(id) || label === '') continue;
    const named = NAMED_EFFORT.exec(label);
    const effortLabel = named?.[2]?.trim() ?? null;
    const effort = effortLabel ? effortLabel.toLowerCase().replace(/\s+/g, '-') : null;
    if (named && effort && id.endsWith(`-${effort}`)) {
      models.push({
        id,
        label,
        family: id.slice(0, -(effort.length + 1)),
        familyLabel: named[1] ?? label,
        effort,
        effortLabel,
      });
    } else {
      models.push({ id, label, family: id, familyLabel: label, effort: null, effortLabel: null });
    }
  }
  return models;
}

function flagLine(help: string, flag: string): string | null {
  const line = help
    .replace(/\r/g, '')
    .split('\n')
    .find((entry) => {
      const text = entry.trimStart();
      return text.startsWith(flag) && /^(\s|$)/.test(text.slice(flag.length));
    });
  return line ?? null;
}

function listIn(line: string | null, separator: RegExp): string[] {
  const inside = line ? /\(([^()]*)\)/.exec(line)?.[1] : undefined;
  return inside
    ? inside
        .split(separator)
        .map((entry) => entry.trim())
        .filter((entry) => /^[a-z][a-z0-9-]*$/.test(entry))
    : [];
}

/** Parses `agy --help`. */
export function parseHelp(help: string, version: string | null): AgyFeatures {
  const skip = flagLine(help, '--dangerously-skip-permissions');
  return {
    version,
    modes: listIn(flagLine(help, '--mode'), /,/),
    efforts: listIn(flagLine(help, '--effort'), /\|/),
    streamJson: /stream-json/.test(flagLine(help, '--input-format') ?? ''),
    conversation: flagLine(help, '--conversation') !== null,
    addDir: flagLine(help, '--add-dir') !== null,
    skipPermissions: skip ? skip.replace(/^\s*--dangerously-skip-permissions\s*/, '').trim() : null,
    usage: /^\s+usage\s{2,}\S/m.test(help),
    login: /^\s*login\s{2,}\S/m.test(help),
  };
}

/**
 * What `agy login --status` says (1.5.30): exit 0 and "Signed in as <address> (<method>)." when
 * signed in, exit 1 when not. `null` for any other ending: nothing is concluded from it.
 */
export function loginStatus(
  code: number | null,
  output: string,
): { readonly signedIn: boolean; readonly label: string | null } | null {
  if (code === 1) return { signedIn: false, label: null };
  if (code !== 0) return null;
  const label =
    /Signed in as\s+([^\s@]+@[^\s@]+\.[^\s@()]+?)[.,]?(?:\s|$)/.exec(output)?.[1] ?? null;
  return { signedIn: true, label };
}

/** Models grouped with their efforts, in the order Antigravity lists them. */
export function families(
  models: readonly AgyModel[],
  effortOrder: readonly string[],
): ModelFamily[] {
  const byId = new Map<string, { label: string; entries: AgyModel[] }>();
  for (const model of models) {
    const family = byId.get(model.family) ?? { label: model.familyLabel, entries: [] };
    family.entries.push(model);
    byId.set(model.family, family);
  }
  const rank = (effort: string) => {
    const at = effortOrder.indexOf(effort);
    return at === -1 ? effortOrder.length : at;
  };
  return [...byId].map(([id, { label, entries }]) => {
    const efforts = entries
      .filter((entry) => entry.effort !== null)
      .map((entry) => ({
        id: entry.effort as string,
        label: entry.effortLabel as string,
        model: entry.id,
      }));
    return {
      id,
      label,
      efforts: [...efforts].sort((a, b) => rank(a.id) - rank(b.id)),
      firstEffort: efforts[0]?.id ?? null,
    };
  });
}
