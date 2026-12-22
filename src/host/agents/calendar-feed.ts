/**
 * The app's own reader of a calendar, for a service whose tool server lets in
 * no app like this one but gives each person a private address of their
 * calendar in iCal format (`CatalogApp.feed`). It only reads: the address can
 * do nothing else, by the service's own word.
 *
 * Whoever holds the address can read the calendar, so it is treated as a key:
 * taken only when it is at the service's own host, sealed in the OS-protected
 * store, asked for on each reading and sent to that host alone, never in a
 * tool's result, a log or an error.
 */
import type { ConnectedApp } from '../../shared/agents';
import { type CatalogApp, catalogApp } from '../../shared/app-catalog';
import type { RemoteTool } from '../tools/remote';
import {
  type CalendarEvent,
  eventsBetween,
  freeBetween,
  isCalendar,
  localTime,
  namedZone,
} from './calendar-ics';
import type { Fetch } from './oauth';
import { type CallResult, RemoteError } from './remote-client';

const READ_MS = 20_000;
/** A calendar read this recently is not read again. */
const KEEP_MS = 60_000;
const LIMIT = 12_000_000;
const DAY = 86_400_000;
const EVENTS_MAX = 100;
const RANGE_MAX = 400;

/** The service of an app connected as a calendar's private address, else null. */
export function feedOf(app: ConnectedApp): CatalogApp | null {
  const transport = app.transport;
  if (transport.kind !== 'key' || transport.service === null) return null;
  const listed = catalogApp(transport.service);
  return listed?.feed === undefined ? null : listed;
}

/**
 * An address as pasted, when it is that service's own private address of a
 * calendar; null for anything else (another host, another page, plain http).
 * `standIn`: a scripted run's own server on this computer, the one exception.
 */
export function feedAddress(
  entry: CatalogApp,
  pasted: string,
  standIn: string | null = null,
): string | null {
  const feed = entry.feed;
  if (feed === undefined || pasted.length > 2000) return null;
  let url: URL;
  try {
    // Services write it with a scheme that calendar programs take: it is the same address.
    url = new URL(pasted.trim().replace(/^webcals?:/i, 'https:'));
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  if (standIn !== null && url.origin === new URL(standIn).origin) return url.href;
  if (url.protocol !== 'https:' || url.port !== '') return null;
  if (!feed.hosts.includes(url.hostname)) return null;
  if (!url.pathname.startsWith(feed.path) || !url.pathname.endsWith('.ics')) return null;
  url.hash = '';
  return url.href;
}

const object = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const DATE = { type: 'string', description: 'A day, YYYY-MM-DD' };

const TOOLS: readonly RemoteTool[] = [
  {
    name: 'list_events',
    description:
      'The events between two days, both included, in the person’s own time zone (today and the next seven days when left out). `search` keeps those whose title, place or notes hold every word.',
    inputSchema: object({ from: DATE, to: DATE, search: { type: 'string' } }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'find_free_time',
    description:
      'The stretches with nothing in them between two days, both included, of at least `minutes` (30 when left out), between two hours of the day (9 and 18 when left out).',
    inputSchema: object({
      from: DATE,
      to: DATE,
      minutes: { type: 'integer', minimum: 5, maximum: 720 },
      from_hour: { type: 'integer', minimum: 0, maximum: 23 },
      to_hour: { type: 'integer', minimum: 1, maximum: 24 },
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

export interface FeedOptions {
  readonly fetch?: Fetch;
  readonly now: () => number;
  /** The reader's time zone. */
  readonly zone: () => string;
  readonly timeoutMs?: number;
}

const number = (value: unknown, fallback: number, low: number, high: number): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(high, Math.max(low, Math.trunc(value)))
    : fallback;

export class FeedClient {
  readonly #address: () => Promise<string>;
  readonly #o: FeedOptions;
  #kept: { readonly at: number; readonly text: string } | null = null;

  constructor(address: () => Promise<string>, options: FeedOptions) {
    this.#address = address;
    this.#o = options;
  }

  reset(): void {
    this.#kept = null;
  }

  async tools(signal: AbortSignal, fresh = false): Promise<readonly RemoteTool[]> {
    if (fresh) {
      this.#kept = null;
      await this.#read(signal);
    }
    return TOOLS;
  }

  async call(name: string, input: unknown, signal: AbortSignal): Promise<CallResult> {
    const given = (typeof input === 'object' && input !== null ? input : {}) as Record<
      string,
      unknown
    >;
    const zone = this.#o.zone();
    const now = this.#o.now();
    const today = localTime(now, zone).slice(0, 10);
    const dayOr = (value: unknown, fallback: string): string => {
      if (value === undefined || value === null || value === '') return fallback;
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error('Write a day as YYYY-MM-DD');
      }
      if (!Number.isFinite(Date.parse(`${value}T00:00:00Z`))) throw new Error('No such day');
      return value;
    };
    const later = (day: string, days: number): string =>
      new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
    const from = dayOr(given.from, today);
    const to = dayOr(given.to, later(from, 7));
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY;
    if (span < 0) throw new Error('`to` is before `from`');
    if (span > RANGE_MAX) throw new Error(`Ask for at most ${RANGE_MAX} days`);
    const midnight = (day: string): number =>
      (namedZone(zone) ?? ((wall: number) => wall))(Date.parse(`${day}T00:00:00Z`));
    const text = await this.#read(signal);
    const events = eventsBetween(text, midnight(from), midnight(later(to, 1)), zone);

    if (name === 'find_free_time') {
      const days = Array.from({ length: span + 1 }, (_one, index) => later(from, index));
      const hourFrom = number(given.from_hour, 9, 0, 23);
      const free = freeBetween(
        events,
        days,
        { from: hourFrom, to: number(given.to_hour, 18, hourFrom + 1, 24) },
        number(given.minutes, 30, 5, 720),
        zone,
        now,
      ).slice(0, EVENTS_MAX);
      return said({
        zone,
        from,
        to,
        free: free.map((one) => ({
          start: localTime(one.start, zone),
          end: localTime(one.end, zone),
          minutes: Math.round((one.end - one.start) / 60_000),
        })),
      });
    }
    if (name !== 'list_events') throw new Error(`No tool ${name}`);
    const fold = (value: string): string =>
      value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const words =
      typeof given.search === 'string' ? fold(given.search).split(/\s+/).filter(Boolean) : [];
    const matching = events.filter((event) => {
      const all = fold(`${event.title} ${event.place} ${event.notes}`);
      return words.every((word) => all.includes(word));
    });
    return said({
      zone,
      from,
      to,
      total: matching.length,
      events: matching.slice(0, EVENTS_MAX).map((event) => shown(event, zone)),
    });
  }

  async #read(signal: AbortSignal): Promise<string> {
    const now = this.#o.now();
    if (this.#kept !== null && now - this.#kept.at < KEEP_MS) return this.#kept.text;
    const address = await this.#address();
    const timeout = AbortSignal.timeout(this.#o.timeoutMs ?? READ_MS);
    let response: Response;
    let text: string;
    try {
      response = await (this.#o.fetch ?? fetch)(address, {
        headers: { accept: 'text/calendar' },
        // The address is the secret: it goes to its own host and is not carried elsewhere.
        redirect: 'error',
        signal: AbortSignal.any([signal, timeout]),
      });
      text = response.ok ? await response.text() : '';
    } catch (error) {
      if (signal.aborted) throw error;
      throw timeout.aborted
        ? new RemoteError('timeout', 'The calendar did not answer in time')
        : new RemoteError('unreachable', 'The calendar did not answer');
    }
    // The person made a new address, or stopped publishing the calendar.
    if ([401, 403, 404, 410].includes(response.status)) {
      throw new RemoteError('lapsed', 'The calendar no longer answers at this address');
    }
    if (!response.ok) {
      throw new RemoteError('status', `The calendar answered ${response.status}`, response.status);
    }
    if (text.length > LIMIT) throw new RemoteError('protocol', 'The calendar is too large');
    if (!isCalendar(text)) throw new RemoteError('protocol', 'That address holds no calendar');
    this.#kept = { at: now, text };
    return text;
  }
}

const shown = (event: CalendarEvent, zone: string) => ({
  id: event.id,
  title: event.title,
  ...(event.allDay
    ? { day: event.day, all_day: true }
    : { start: localTime(event.start, zone), end: localTime(event.end, zone) }),
  ...(event.place === '' ? {} : { place: event.place }),
  ...(event.notes === '' ? {} : { notes: event.notes }),
  ...(event.link === '' ? {} : { link: event.link }),
});

const said = (result: Record<string, unknown>): CallResult => ({
  content: [{ type: 'text', text: JSON.stringify(result) }],
  isError: false,
  structured: result,
});
