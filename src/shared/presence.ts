/**
 * The chief of staff speaks first: what it says when the person is active
 * (the greeting), the reply it prepares for a mail, and the small cards it
 * leaves under a greeting (going on with a project, one thing it can do).
 *
 * The facts of a greeting are gathered by the app without a model: every item
 * the chief writes cites one of them by its tag, and the place each one lives
 * is one click away. Payload rule (see rpc/spec.ts): plain JSON only, optional
 * values are `null`.
 */

import type { RoutineSchedule } from './agents';
import { choice, flag } from './setting';

/** Where one click on an item of a greeting goes. */
export type PresencePlace =
  /** An agent's conversation, at an item when there is one. */
  | {
      readonly kind: 'agent';
      readonly agentId: string;
      readonly threadId: string | null;
      readonly itemId: string | null;
    }
  /** A thread of the Code section. */
  | { readonly kind: 'thread'; readonly threadId: string };

/**
 * What a fact is about. Agents: an ask, a question, a page to take over, an
 * offer, a routine paused after failures, a tool signed out, a result not read,
 * an agent's turn or routine or watch that failed, an agent at its plan limit.
 * Code: a thread that waits for the person, one that finished or failed unread,
 * changes not shipped. Apps: a reply prepared for a mail.
 */
export const PRESENCE_FACT_KINDS = [
  'approval',
  'question',
  'takeOver',
  'proposal',
  'routinePaused',
  'signedOut',
  'unread',
  'failed',
  'limited',
  'runFailed',
  'watchFailed',
  'codeWaiting',
  'codeDone',
  'codeFailed',
  'codeShip',
  'draft',
] as const;
export type PresenceFactKind = (typeof PRESENCE_FACT_KINDS)[number];

/** One fact a greeting was written from. */
export interface PresenceFact {
  /** Stable while it is the same fact: a fact is greeted once. */
  readonly key: string;
  readonly kind: PresenceFactKind;
  readonly source: 'agents' | 'code' | 'apps';
  /** How the chief cites it in its words: `1`, `2`… */
  readonly tag: string;
  /** The line the chief read, written by the app in English. */
  readonly text: string;
  /** What it is about, as the person reads it on the row: an agent's, a thread's or a project's name. */
  readonly about: string;
  /**
   * The thing's own words, as it said them: the question asked, the thread's last words, the
   * error, a reply's subject. `null` when there are none.
   */
  readonly detail: string | null;
  /** A number the row says: changed files, commits not pushed; `null` otherwise. */
  readonly count: number | null;
  readonly place: PresencePlace;
  readonly at: number;
}

/** What the greeting's small picture shows: the chief's face in a mood that fits. */
export type GreetingMood = 'glad' | 'calm' | 'keen';

/**
 * One time the chief spoke first. `first`: the first activity of the
 * person's day; `back`: they came back after `awayMs` and something new waited.
 */
export interface Greeting {
  readonly id: string;
  readonly agentId: string;
  readonly threadId: string | null;
  readonly turnId: string | null;
  readonly kind: 'first' | 'back';
  /** The local day it belongs to (`YYYY-MM-DD`). */
  readonly day: string;
  readonly awayMs: number | null;
  /** The facts it was written from, in the order the chief got them. */
  readonly facts: readonly PresenceFact[];
  /** What waited from before, already greeted: counted, never listed again. */
  readonly older: number;
  readonly mood: GreetingMood;
  readonly state: 'writing' | 'done' | 'failed';
  readonly error: string | null;
  /** The first line the chief wrote, plain, for a toast. */
  readonly said: string | null;
  readonly createdAt: number;
  readonly endedAt: number | null;
}

/**
 * A reply the chief prepared for a mail: nothing is sent until the person
 * presses Send, and then it goes through that app's own tool.
 */
export interface ReplyDraft {
  readonly id: string;
  readonly agentId: string;
  readonly threadId: string;
  /** Its card in the conversation. */
  readonly itemId: string | null;
  readonly appId: string;
  /** The app's name when it was prepared. */
  readonly app: string;
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  /** The mail it answers, in one line (who wrote, about what); `null` when not said. */
  readonly about: string | null;
  /** The message that brought that mail into the conversation, when there is one. */
  readonly sourceItemId: string | null;
  /** Where a fact the reply states comes from; absent or null when it states none. */
  readonly source?: ReplySource | null;
  readonly state: 'ready' | 'sending' | 'sent' | 'failed';
  /** Why it was not sent, in the app's or the app's own words. */
  readonly error: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly sentAt: number | null;
}

/**
 * Where a fact a prepared reply states comes from: the person's answer (`by` names the agent
 * that answered for them, null when they did), or something the agent read, in its words
 * ("Ledger's report of Dec 12").
 */
export type ReplySource =
  | { readonly kind: 'answer'; readonly by: string | null }
  | { readonly kind: 'read'; readonly what: string };

/** What the chief can do that the person has not used yet, shown one a day in the first days. */
export const CAPABILITIES = ['briefing', 'team', 'apps', 'watch'] as const;
export type Capability = (typeof CAPABILITIES)[number];

/**
 * A concrete offer, made from the person's own material: the hour their day starts (a daily
 * briefing then), a project (an agent for it), a connected app (a watch on it).
 */
export interface TipOffer {
  readonly capability: Capability;
  /** The project or app the offer names, when it names one. */
  readonly subject: string | null;
  /** The project's folder (`team`) or the app's id (`watch`), when the offer has one. */
  readonly ref: string | null;
  /** `briefing`: the local time it would come at (`HH:MM`). */
  readonly time: string | null;
}

/**
 * A routine or a watch the chief offers from what it saw: the follow-up that
 * waits on the routine suggestion and the watch's life reaching main. It is
 * the suggestion's own draft, so Set it up makes exactly what was described,
 * through the one path a suggestion is accepted by. Nothing makes one yet:
 * the shape and the card's place (an `offer` nudge, its own column) are
 * ready, and no card is drawn for it until it is made.
 */
export interface RoutineOffer {
  readonly kind: 'routine' | 'watch';
  /** The agent that would run it. */
  readonly agentId: string;
  /** Its name, as the suggestion gives it. */
  readonly name: string;
  /** Why it is offered: the facts it comes from, in one line. */
  readonly why: string;
  /** `routine`: when it runs; `watch`: null. */
  readonly schedule: RoutineSchedule | null;
  /** `watch`: the connected app it reads; `routine`: null. */
  readonly appId: string | null;
  /** The suggestion it is: accepting the card accepts this, nothing is copied. */
  readonly proposalId: string;
}

/**
 * A small card the chief leaves under a greeting: `stillGoing` asks whether
 * the person goes on with a project left untouched; `tip` shows one thing the
 * chief can do; `offer` (not made yet) a routine or watch made for what it saw.
 * `later` is Not now, remembered.
 */
export interface Nudge {
  readonly id: string;
  readonly kind: 'stillGoing' | 'tip' | 'offer';
  readonly agentId: string;
  readonly threadId: string | null;
  readonly itemId: string | null;
  readonly greetingId: string | null;
  /** `stillGoing`: the project, its newest thread and when it was last worked on. */
  readonly project: {
    readonly id: string;
    readonly name: string;
    readonly threadId: string | null;
    readonly lastAt: number;
    /** Threads still open in it. */
    readonly open: number;
  } | null;
  /** `tip`: the offer, and how far along the person is (one mark per capability). */
  readonly tip: {
    readonly offer: TipOffer;
    readonly marks: readonly { readonly capability: Capability; readonly seen: boolean }[];
  } | null;
  /** `offer`: the routine or watch offered. */
  readonly offer: RoutineOffer | null;
  readonly state: 'open' | 'accepted' | 'later' | 'failed';
  readonly error: string | null;
  readonly createdAt: number;
  readonly answeredAt: number | null;
}

/** Why a reply did not go when the app's sign-in lapsed: the interface says it and offers to reconnect. */
export function lapsedReason(app: string): string {
  return `The sign-in to ${app} lapsed`;
}

/** The items a greeting may name. */
export const GREETING_ITEMS = 3;

const ITEM_LINE = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/;

/** The tags a greeting's words cite on its item lines, in their order, each once and only known ones. */
export function citedTags(text: string, facts: readonly Pick<PresenceFact, 'tag'>[]): string[] {
  const known = new Set(facts.map((fact) => fact.tag));
  const cited: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!ITEM_LINE.test(line)) continue;
    for (const match of line.matchAll(/\[(\d{1,2})\]/g)) {
      const tag = match[1] as string;
      if (known.has(tag) && !cited.includes(tag)) cited.push(tag);
    }
  }
  return cited.slice(0, GREETING_ITEMS);
}

/**
 * A greeting as it is drawn: the chief's words without its item lines, and the facts those
 * lines cite, each drawn from the fact itself so it is one click away and never more than
 * what was gathered. A list that cites nothing known shows the most useful facts instead.
 */
export function greetingParts(
  text: string,
  facts: readonly PresenceFact[],
): { readonly words: string; readonly items: readonly PresenceFact[]; readonly after: string } {
  // What comes after the list (an idea, at most) stays after it.
  const lines = text.split(/\r?\n/);
  const last = lines.findLastIndex((line) => ITEM_LINE.test(line));
  const prose = (part: readonly string[]): string =>
    part
      .filter((line) => !ITEM_LINE.test(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const cited = citedTags(text, facts);
  // The rows keep the app's order (the most useful first), whatever order the words cited them in.
  const items =
    cited.length > 0
      ? facts.filter((fact) => cited.includes(fact.tag))
      : facts.slice(0, GREETING_ITEMS);
  // With no rows drawn, nothing is said after them: the words stay in their order.
  if (last < 0 || items.length === 0) return { words: prose(lines), items, after: '' };
  return { words: prose(lines.slice(0, last)), items, after: prose(lines.slice(last + 1)) };
}

/**
 * When the chief speaks first: when the person comes back after hours with
 * something new (`back`, which also greets the first time each day), only the
 * first time each day (`daily`), or never.
 */
export const SPEAKS_FIRST = ['back', 'daily', 'never'] as const;
export type SpeaksFirst = (typeof SPEAKS_FIRST)[number];

export const presenceSettings = {
  speaksFirst: choice(SPEAKS_FIRST, 'back'),
  /** One thing the chief can do, shown once a day under its greeting in the first days. */
  dailyTip: flag(true),
};
