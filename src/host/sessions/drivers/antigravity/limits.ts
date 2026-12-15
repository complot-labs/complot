/**
 * Antigravity's plan usage, read with its own command `agy usage --json`
 * ("Show account quota usage", 1.5.22 and later; the same answer as
 * `agy -p "/usage"`). It costs no turn and the app never reads its sign-in:
 * Antigravity asks with its own. One read starts the tool for a few seconds
 * (3.8 s seen here; the maker's issue #2169 measures up to 6.5 s, as it starts
 * the person's configured tool servers first).
 *
 * What it answers, from the maker's issue #1045, the JSON names inside agy
 * 1.5.30 and its release notes: model groups (`display_name`), each with
 * buckets of `window`, `remaining_fraction` (0–1) or `remaining_amount` (a
 * count), `disabled` and `reset_time`, a field left out when unknown. The
 * maker's page: "the models in a group share a weekly limit and a five-hour
 * limit". Not recorded on this computer: its account is "not eligible for
 * Antigravity". An API key sign-in has no account quota (exit code 2).
 */

import type { LimitWindow, ProviderLimits } from '../../../../shared/sessions.ts';
import { humanize, isIdentifier, planWindowName } from '../../../../shared/wording.ts';
import type { CommandRunner } from '../acp/process.ts';
import { AGY_ENV } from './session.ts';
import type { AgyStrings } from './strings.ts';

/** Within the usage book's own wait for an answer. */
const USAGE_TIMEOUT_MS = 24_000;
/** An account the tool said cannot report is not asked again before this, or a new check. */
const UNABLE_FOR_MS = 6 * 60 * 60_000;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A protobuf time, as its JSON writes it (text) or as seconds and nanos. */
function timeMs(value: unknown): number | null {
  if (typeof value === 'string') {
    const at = Date.parse(value);
    return Number.isFinite(at) ? at : null;
  }
  const parts = record(value);
  const seconds = Number(parts?.seconds);
  return parts !== null && Number.isFinite(seconds)
    ? seconds * 1000 + Number(parts.nanos ?? 0) / 1e6
    : null;
}

/** The groups, wherever the command's answer holds them. */
function groupsOf(answer: unknown): unknown[] | null {
  const root = record(answer);
  if (root === null) return null;
  for (const holder of [root, record(root.data), record(record(root.command)?.data)]) {
    if (Array.isArray(holder?.groups)) return holder.groups;
  }
  return null;
}

/** The window's word as the tool wrote it, as words ("WEEKLY", "five_hour" → "Weekly", "Five hour"). */
function windowWords(window: string): string {
  const text = /^[A-Z][A-Z0-9_]*$/.test(window) ? window.toLowerCase() : window;
  return isIdentifier(text) ? humanize(text) : text;
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function spanMs(window: Pick<LimitWindow, 'id' | 'label'>): number | null {
  const span = planWindowName(window).span;
  if (span === null) return null;
  switch (span.unit) {
    case 'minute':
      return span.count * 60_000;
    case 'hour':
      return span.count * HOUR;
    case 'day':
      return span.count * DAY;
    case 'daily':
      return DAY;
    case 'weekly':
      return 7 * DAY;
    default:
      return null;
  }
}

/**
 * The windows the answer holds, each named "<its window> <its group>"; `null`
 * when the answer holds no groups at all. A bucket with no share of a limit
 * (counted with no ceiling, disabled, or with nothing known) is left out.
 */
export function agyWindows(answer: unknown): LimitWindow[] | null {
  const groups = groupsOf(answer);
  if (groups === null) return null;
  const windows: LimitWindow[] = [];
  for (const entry of groups) {
    const group = record(entry);
    const name = typeof group?.display_name === 'string' ? group.display_name.trim() : '';
    const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
    for (const item of buckets) {
      const bucket = record(item);
      const fraction = bucket?.remaining_fraction;
      if (bucket === null || bucket.disabled === true) continue;
      if (typeof fraction !== 'number' || !Number.isFinite(fraction)) continue;
      const own = typeof bucket.display_name === 'string' ? bucket.display_name.trim() : '';
      const window = typeof bucket.window === 'string' ? windowWords(bucket.window.trim()) : own;
      const label = [window, name].filter((part) => part !== '').join(' ');
      if (label === '') continue;
      const used = Math.round((1 - Math.max(0, Math.min(1, fraction))) * 1000) / 10;
      const named = { id: slug([name, bucket.window ?? own].join(' ')), label };
      const duration = spanMs(named);
      windows.push({
        ...named,
        usedPercent: used,
        resetsAt: timeMs(bucket.reset_time),
        ...(duration === null ? {} : { durationMs: duration }),
      });
    }
  }
  return windows;
}

/** The first line of what the tool wrote, without an address in it, to say why a read failed. */
function firstLine(text: string): string | null {
  const line = text
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part !== '');
  if (line === undefined || /:\/\//.test(line) || line.length > 200) return null;
  return line.replace(/^error:\s*/i, '');
}

export interface AgyUsageOptions {
  readonly run: () => CommandRunner;
  readonly words: () => AgyStrings;
  readonly now: () => number;
  /** Where the command runs: the driver's own folder, never a project. */
  readonly cwd: () => string;
  /** An added account's environment (`homeEnvironment`); none for the person's own. */
  readonly env?: Readonly<Record<string, string>>;
}

/** Reads Antigravity's usage through its own command, and remembers an account that cannot report. */
export class AgyUsage {
  readonly #o: AgyUsageOptions;
  #unable: { readonly reason: string; readonly at: number } | null = null;

  constructor(options: AgyUsageOptions) {
    this.#o = options;
  }

  /** The tools were looked at again: an account that could not report is asked again. */
  forget(): void {
    this.#unable = null;
  }

  async read(path: string): Promise<ProviderLimits> {
    const words = this.#o.words();
    const now = this.#o.now();
    if (this.#unable !== null && now - this.#unable.at < UNABLE_FOR_MS) {
      return nothing(this.#unable.reason, now);
    }
    const result = await this.#o.run()(
      { path, args: ['usage', '--json'], cwd: this.#o.cwd(), env: { ...this.#o.env, ...AGY_ENV } },
      USAGE_TIMEOUT_MS,
    );
    if (result.timedOut) throw new Error(words.limitsTimedOut);
    if (result.code === 0) {
      let answer: unknown = null;
      try {
        answer = JSON.parse(result.stdout);
      } catch {
        throw new Error(words.limitsUnread);
      }
      const windows = agyWindows(answer);
      if (windows === null) throw new Error(words.limitsUnread);
      if (windows.length === 0) return nothing(words.limitsNone, now);
      return {
        providerId: 'antigravity',
        account: null,
        state: windows.some((window) => window.usedPercent >= 100) ? 'reached' : 'ok',
        windows,
        updatedAt: now,
        unavailable: null,
      };
    }
    // Said once per account, then left alone: asking again would start the tool for the same answer.
    const reason = /not eligible/i.test(result.stderr)
      ? words.limitsNotEligible
      : result.code === 2
        ? words.limitsApiKey
        : null;
    if (reason !== null) {
      this.#unable = { reason, at: now };
      return nothing(reason, now);
    }
    throw new Error(firstLine(result.stderr) ?? words.limitsFailed(result.code));
  }
}

function nothing(reason: string, now: number): ProviderLimits {
  return {
    providerId: 'antigravity',
    account: null,
    state: 'unknown',
    windows: [],
    updatedAt: now,
    unavailable: reason,
  };
}
