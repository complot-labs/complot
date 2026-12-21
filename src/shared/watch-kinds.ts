/**
 * What a watch can follow besides a mail account, and how it decides to wake
 * its agent. Plain data with no Node or DOM, so the host, the interface and
 * the tools all read the same shapes.
 *
 * A watch follows one of three things:
 * - `app`: a connected app. With no tool it lists what arrives (a mail
 *   account, as watches always did); with a tool, that read-only tool is
 *   called with fixed arguments on every look and the answers are compared.
 * - `page`: one part of a page in the agent's own browser, signed-in pages
 *   included, read on a page the watch keeps for itself.
 * - `address`: an address read without a browser (a feed, a JSON document, a
 *   plain page): the cheap way, for anything public.
 *
 * A look spends no model turn. The agent is woken only when its test is true
 * (`WatchTest`), with what changed, before and after.
 */
import type { Ending, Life } from './routine-life';

export const WATCH_KINDS = ['app', 'page', 'address'] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

/**
 * The part of a page a watch reads, kept so it survives small changes of the
 * page: a selector made only of the element's stable marks (an id that is not
 * generated, test and aria attributes, class names that are words), the
 * heading or label that stood before it, and its tag. A look tries the
 * selector first, then the heading; when neither finds it, the part is gone.
 */
export interface PagePart {
  readonly css: string;
  /** The nearest heading or label before it, as the page showed it. */
  readonly anchor: string | null;
  /** Its tag, lowercase. */
  readonly tag: string;
  /** What it is, in a few words (its accessible name, or what the agent called it). */
  readonly label: string;
}

export type WatchTarget =
  | {
      readonly kind: 'app';
      /** `null`: what arrives in the app (its listing tool, chosen by the app). */
      readonly tool: string | null;
      readonly args: Readonly<Record<string, unknown>> | null;
    }
  | {
      readonly kind: 'page';
      readonly url: string;
      readonly part: PagePart | null;
      /** Reload on every look; otherwise the page updates itself (a live scoreboard). */
      readonly reload: boolean;
    }
  | {
      readonly kind: 'address';
      readonly url: string;
      /** A JSON path (`data.score`) or words the part of the text starts with; `null`: all of it. */
      readonly part: string | null;
    };

/**
 * What wakes the agent. By default any change of what the watch reads; or a
 * test the app runs itself, which costs no turn until it is true: some words
 * appear or disappear, the first number passes a value, a list gains an item.
 *
 * `byDefault`: nobody chose it. When the first look finds a list, the test
 * becomes `gains`: an item that left, or a mail marked as read, is no news.
 */
export type WatchTest =
  | { readonly kind: 'changes'; readonly byDefault?: true }
  | { readonly kind: 'gains' }
  | { readonly kind: 'appears' | 'disappears'; readonly text: string }
  | { readonly kind: 'above' | 'below'; readonly value: number };

export const WATCH_TESTS = ['changes', 'appears', 'disappears', 'above', 'below', 'gains'] as const;
export type WatchTestKind = (typeof WATCH_TESTS)[number];

/** A watch's life: a routine's three, or `once` ("tell me when…" ends after it told). */
export type WatchLife = Life | { readonly kind: 'once' };

/**
 * Why a watch stopped looking on its own, after a few tries: the site signed
 * it out, it is blocked for this agent, what it read is gone, it keeps
 * failing, or its agent's turns do (`turns`: what it saw is kept, and told when
 * it is turned on again). The person is told once, with the one thing to do.
 */
export type WatchStopReason = 'signedOut' | 'blocked' | 'gone' | 'failing' | 'turns';

export interface WatchStop {
  readonly reason: WatchStopReason;
  readonly at: number;
  /** The site's or the system's own words, a detail only. */
  readonly detail: string | null;
}

export type { Ending };

/**
 * The shortest time between two looks: one second for every kind. The person
 * chooses; nothing is forced. A look is the app's own work (one small read of a
 * part, one request, one call to an app's server) and never a model turn, so a
 * fast watch stays cheap: the agent is woken only when something changed. A look
 * that has not finished is never started again on top of itself. The longest is a day.
 */
export const WATCH_FLOOR = { live: 1, reload: 1, address: 1, app: 1 } as const;
export const WATCH_LONGEST = 24 * 60 * 60;

export type WatchPace = keyof typeof WATCH_FLOOR;

/** A part of an address the form offers: where it is, its words, and what it holds now. */
export interface AddressPart {
  /** What the watch reads (a JSON path, or the words a line starts with); `null`: all of it. */
  readonly part: string | null;
  /** Its path in words ("match › score"), or the line; empty for all of it. */
  readonly label: string;
  readonly now: string;
}

/**
 * What a watch follows as the person tells kinds apart (one glyph each, everywhere it is drawn):
 * mail arriving in an app, an app's read tool, a page in the agent's browser, a web address.
 */
export type WatchShape = 'mail' | 'tool' | 'page' | 'address';

export function watchShapeOf(watch: {
  readonly kind: WatchKind;
  readonly target: WatchTarget | null;
}): WatchShape {
  if (watch.kind === 'page') return 'page';
  if (watch.kind === 'address') return 'address';
  return watch.target?.kind === 'app' && watch.target.tool !== null ? 'tool' : 'mail';
}

export function paceOf(target: WatchTarget | null): WatchPace {
  if (target === null || target.kind === 'app') return 'app';
  if (target.kind === 'address') return 'address';
  return target.reload ? 'reload' : 'live';
}

/**
 * A burst is one wake: changes seen within this long of a wake-up are told
 * together, in the next one. Changes that come while the agent still works on
 * the last wake wait for it too, and are told together after.
 */
export const WAKE_WINDOW_SECONDS = 5;

/** Looks in a row that fail before a watch stops and says so (an unreachable network only waits). */
export const STOP_AFTER_TRIES = 3;

/** The longest reading kept and shown (characters). */
export const READING_LIMIT = 2000;

/** Checks a test that crossed a boundary (an RPC, a tool call) and returns a clean copy. */
export function parseWatchTest(raw: unknown): WatchTest {
  if (raw === undefined || raw === null) return { kind: 'changes' };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('A test is an object');
  const value = raw as Record<string, unknown>;
  switch (value.kind) {
    case 'changes':
    case 'gains':
      return { kind: value.kind };
    case 'appears':
    case 'disappears': {
      const text = typeof value.text === 'string' ? value.text.replace(/\s+/g, ' ').trim() : '';
      if (text === '' || text.length > 200) throw new Error('Say the words to look for (1–200)');
      return { kind: value.kind, text };
    }
    case 'above':
    case 'below': {
      const number = typeof value.value === 'number' ? value.value : Number(value.value);
      if (!Number.isFinite(number)) throw new Error('Give the number to compare with');
      return { kind: value.kind, value: number };
    }
    default:
      throw new Error(`A test is one of ${WATCH_TESTS.join(', ')}`);
  }
}

const ADDRESS_LIMIT = 2000;

function address(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error('Give a full address, like https://example.com/feed');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only http and https addresses are watched');
  }
  if (url.href.length > ADDRESS_LIMIT) throw new Error('The address is too long');
  return url.href;
}

function shortText(raw: unknown, limit: number): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new Error('Expected words');
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length > limit) throw new Error(`At most ${limit} characters`);
  return text === '' ? null : text;
}

/** Checks what a watch follows when it crossed a boundary (an RPC) and returns a clean copy. */
export function parseWatchTarget(raw: unknown): WatchTarget | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('A target is an object');
  const value = raw as Record<string, unknown>;
  switch (value.kind) {
    case 'app': {
      const tool = shortText(value.tool, 80);
      const args = value.args;
      if (
        args !== undefined &&
        args !== null &&
        (typeof args !== 'object' || Array.isArray(args))
      ) {
        throw new Error('A tool’s arguments are an object');
      }
      if (args !== undefined && args !== null && JSON.stringify(args).length > 4000) {
        throw new Error('The tool’s arguments are too long');
      }
      return {
        kind: 'app',
        tool,
        args: tool === null ? null : ((args as Record<string, unknown> | null | undefined) ?? {}),
      };
    }
    case 'address':
      return { kind: 'address', url: address(value.url), part: shortText(value.part, 200) };
    case 'page': {
      const part = value.part;
      let clean: PagePart | null = null;
      if (part !== undefined && part !== null) {
        if (typeof part !== 'object' || Array.isArray(part)) throw new Error('A part is an object');
        const p = part as Record<string, unknown>;
        clean = {
          css: typeof p.css === 'string' ? p.css.slice(0, 1000) : '',
          anchor: shortText(p.anchor, 200),
          tag: typeof p.tag === 'string' ? p.tag.slice(0, 40).toLowerCase() : 'div',
          label: shortText(p.label, 120) ?? '',
        };
      }
      return { kind: 'page', url: address(value.url), part: clean, reload: value.reload === true };
    }
    default:
      throw new Error('A watch follows an app, a page or an address');
  }
}
