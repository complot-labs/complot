/**
 * What an agent's tool makes its work wait for: its plan's limit until it resets, or the person
 * signing in. Rooms and delegations refuse such an agent; a routine or a watch waits here and
 * goes on by itself, because nobody is there to try again.
 *
 * Two things tell it. Before a turn: what is known of the tool now (its sign-in, its plan's
 * windows). After one: a turn that met the limit or the sign-out itself (`met`), for a tool that
 * reports no figure, or a sign-in that lapsed since the last look. What was met holds until its
 * time, or for `TRY_AGAIN_MS` when the tool gave none (a refused turn costs nothing), and goes
 * at once when a turn of the tool completes or the person signs in again.
 */
import type { ToolWait } from '../../shared/agents';
import type { LimitWindow, ProviderLimits, ProviderStatus } from '../../shared/sessions';
import type { TurnOutcome } from '../sessions/engine/service';

/** How long something with no known end is waited for before a turn is tried again. */
export const TRY_AGAIN_MS = 60 * 60_000;

/** The tool an agent runs on, as this looks at it: a limit can be one model's alone. */
export interface OnTool {
  readonly providerId: string;
  readonly controls: Readonly<Record<string, string>>;
}

export interface ToolWaitsHost {
  provider(id: string): Pick<ProviderStatus, 'state'> | null;
  /** The plan usage of the account in use. */
  limits(id: string): Pick<ProviderLimits, 'state' | 'windows' | 'updatedAt' | 'account'> | null;
  now(): number;
}

interface Met {
  readonly wait: ToolWait;
  readonly at: number;
  /** The account it was met with. */
  readonly account: string | null;
  /** Until when it is believed. */
  readonly again: number;
}

/**
 * A window that counts one model (or one feature) alone: Claude Code's `seven_day_opus`, a
 * bucket of Codex's own (`<bucket>.primary`). Full, it says nothing about another model, and the
 * app does not match a tool's window names to its model names: the turn is sent, and a refusal
 * says it with its own reset.
 */
function ofOneModel(window: LimitWindow): boolean {
  return /^(?:five_hour|seven_day)_./.test(window.id) || window.id.includes('.');
}

export class ToolWaits {
  readonly #host: ToolWaitsHost;
  readonly #met = new Map<string, Met>();

  constructor(host: ToolWaitsHost) {
    this.#host = host;
  }

  /** What a turn of this agent would wait for now; `null`: it can be sent. */
  of(on: OnTool): ToolWait | null {
    if (this.#host.provider(on.providerId)?.state === 'signedOut') {
      return { for: 'signIn', until: null };
    }
    const now = this.#host.now();
    const met = this.#met.get(keyOf(on));
    if (met !== undefined && met.again > now && !this.#lifted(on.providerId, met)) return met.wait;
    const full = this.#full(on.providerId, now);
    if (full === undefined) return null;
    if (full !== null) return { for: 'limit', until: full };
    // At its limit with no reset said: tried again now and then, never held for good.
    if (met !== undefined) return null;
    return this.#keep(on, { for: 'limit', until: null }, now);
  }

  /**
   * How a turn (or a message that never started one) ended: what its agent's work waits for, or
   * `null` when it ended for a reason of its own.
   */
  after(on: OnTool, outcome: TurnOutcome): ToolWait | null {
    if (outcome.status === 'completed') {
      const met = this.#met.get(keyOf(on));
      if (met !== undefined) this.#met.set(keyOf(on), { ...met, again: 0 });
      return null;
    }
    if (outcome.status === 'interrupted') return null;
    const said = outcome.waitsFor ?? null;
    if (said === null) return this.of(on);
    const now = this.#host.now();
    const until = said.until !== null && said.until > now ? said.until : null;
    return this.#keep(on, { for: said.for, until }, now);
  }

  /** The person signed in to the tool (or changed its account): what was met with it is over. */
  signedIn(providerId: string): void {
    for (const key of [...this.#met.keys()]) {
      if (key.startsWith(`${providerId}\n`)) this.#met.delete(key);
    }
  }

  #keep(on: OnTool, wait: ToolWait, now: number): ToolWait {
    const account = this.#host.limits(on.providerId)?.account ?? null;
    this.#met.set(keyOf(on), { wait, at: now, account, again: wait.until ?? now + TRY_AGAIN_MS });
    return wait;
  }

  /** The tool runs on another account now, or a figure read since says its plan has room again. */
  #lifted(providerId: string, met: Met): boolean {
    const limits = this.#host.limits(providerId);
    if (limits?.state !== 'ok' && limits?.state !== 'warning') return false;
    if (limits.account !== met.account) return true;
    return met.wait.for === 'limit' && (limits.updatedAt ?? 0) > met.at;
  }

  /** The latest reset of the full windows; `null`: full with none said; `undefined`: not full. */
  #full(providerId: string, now: number): number | null | undefined {
    const limits = this.#host.limits(providerId);
    if (limits?.state !== 'reached') return undefined;
    const full = limits.windows.filter((window) => window.usedPercent >= 100);
    const shared = full.filter((window) => !ofOneModel(window));
    if (full.length > 0 && shared.length === 0) return undefined;
    const resets = shared.flatMap((window) => (window.resetsAt === null ? [] : [window.resetsAt]));
    if (resets.length === 0) return null;
    const last = Math.max(...resets);
    // A figure read before its reset, not read again since: that limit is over.
    return last > now ? last : undefined;
  }
}

function keyOf(on: OnTool): string {
  return `${on.providerId}\n${on.controls.model ?? ''}`;
}
