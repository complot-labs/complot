/**
 * Reading what a watch follows, besides a page in the agent's browser (that is
 * the browser domain's: `browser/watch-pages.ts`): an address read without a
 * browser, and an app's read tool called with fixed arguments. Each gives a
 * `Reading`, or fails with a `WatchLookError` the runner words and counts.
 */

import type { WatchFailure } from '../../shared/agents';
import type { AddressPart } from '../../shared/watch-kinds';
import type { CallResult } from './remote-client';
import { type Reading, reading, tidy } from './watch-read';

/** Why a look failed. `unreachable` only waits (the network may come back); the rest count toward a stop. */
export class WatchLookError extends Error {
  override readonly name = 'WatchLookError';
  readonly reason: WatchFailure;
  readonly detail: string | null;

  constructor(reason: WatchFailure, message: string, detail: string | null = null) {
    super(message);
    this.reason = reason;
    this.detail = detail;
  }
}

/** One GET's answer, as the agent's browser profile or a plain fetch gives it. */
export interface AddressResponse {
  readonly status: number;
  readonly url: string;
  readonly contentType: string | null;
  readonly body: string;
}

const ITEM_TEXT = 300;
const ITEMS_READ = 100;

/** The address's status, as a look's failure; `null` when it answered. */
export function statusFailure(status: number): WatchLookError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) return new WatchLookError('signedOut', 'The site asks to sign in', '401');
  if (status === 403) return new WatchLookError('blocked', 'The site refused the read', '403');
  if (status === 404 || status === 410)
    return new WatchLookError('gone', 'The address is gone', String(status));
  if (status === 429 || status >= 500)
    return new WatchLookError('unreachable', 'The site did not answer', String(status));
  return new WatchLookError('other', `The site answered ${status}`, String(status));
}

/** What an address answered, as a reading of its `part` (a JSON path or the words a part starts with). */
export function readAddressBody(response: AddressResponse, part: string | null): Reading {
  const failure = statusFailure(response.status);
  if (failure !== null) throw failure;
  const body = response.body;
  const type = (response.contentType ?? '').toLowerCase();
  const trimmed = body.trimStart();
  if (type.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let value: unknown;
    try {
      value = JSON.parse(body) as unknown;
    } catch {
      value = undefined;
    }
    if (value !== undefined) return jsonReading(value, part);
  }
  if (/<(rss|feed|rdf:RDF)[\s>]/i.test(trimmed.slice(0, 2000))) {
    const items = feedItems(body);
    if (items !== null) return listReading(items);
  }
  const text = /<html[\s>]|<body[\s>]|<div[\s>]|<p[\s>]/i.test(body) ? htmlText(body) : body;
  return reading(partOfText(tidy(text), part));
}

/** How many parts the form offers past Everything. */
const PARTS_OFFERED = 12;
const NOW_TEXT = 60;

const clip = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

/**
 * What an address answered, as parts to pick from: all of it first, then each value of a JSON
 * answer (its path as words, what it is now) or each line of a page. A feed is read whole.
 */
export function addressParts(response: AddressResponse): AddressPart[] {
  const whole = readAddressBody(response, null);
  const all: AddressPart = {
    part: null,
    label: '',
    now: clip(whole.text.split('\n')[0] ?? '', NOW_TEXT),
  };
  const body = response.body.trimStart();
  const type = (response.contentType ?? '').toLowerCase();
  if (type.includes('json') || body.startsWith('{') || body.startsWith('[')) {
    try {
      return [all, ...jsonParts(JSON.parse(response.body) as unknown)];
    } catch {
      // Not JSON after all: read as text below.
    }
  }
  if (whole.ids !== null) return [all];
  const lines = whole.text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return [
    all,
    ...[...new Set(lines)]
      .slice(0, PARTS_OFFERED)
      .map((line) => ({ part: clip(line, 80), label: clip(line, NOW_TEXT), now: '' })),
  ];
}

function jsonParts(value: unknown): AddressPart[] {
  const parts: AddressPart[] = [];
  const walk = (at: unknown, path: string, words: string, depth: number): void => {
    if (parts.length >= PARTS_OFFERED) return;
    if (Array.isArray(at)) {
      if (path !== '') {
        parts.push({
          part: path,
          label: words,
          now: at.length === 1 ? '1 item' : `${at.length} items`,
        });
      }
      return;
    }
    if (at !== null && typeof at === 'object') {
      if (depth > 4) return;
      for (const [key, item] of Object.entries(at)) {
        walk(
          item,
          path === '' ? key : `${path}.${key}`,
          words === '' ? key : `${words} › ${key}`,
          depth + 1,
        );
      }
      return;
    }
    if (path === '') return;
    parts.push({
      part: path,
      label: words,
      now: clip(typeof at === 'string' ? at : JSON.stringify(at), NOW_TEXT),
    });
  };
  walk(value, '', '', 0);
  return parts;
}

/** The lines from the first one holding `part` (up to ten); all of it with no part. */
export function partOfText(text: string, part: string | null): string {
  if (part === null || part.trim() === '') return text;
  const want = part.trim().toLocaleLowerCase();
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.toLocaleLowerCase().includes(want));
  if (at < 0) throw new WatchLookError('gone', 'What the watch reads is not there any more');
  return lines.slice(at, at + 10).join('\n');
}

// ------------------------------------------------------------------- JSON

const ID_KEYS = ['id', 'guid', 'uuid', 'key', 'slug', 'url', 'link', 'messageId', 'number'];

/** A JSON path: `data.items`, `scores[0].home`, `$.a.b`. */
export function jsonAt(value: unknown, path: string | null): unknown {
  if (path === null || path.trim() === '' || path.trim() === '$') return value;
  let current: unknown = value;
  const steps = path
    .trim()
    .replace(/^\$\.?/, '')
    .split(/\.|\[(\d+)\]/)
    .filter((step) => step !== undefined && step !== '');
  for (const step of steps) {
    if (current === null || typeof current !== 'object') {
      throw new WatchLookError('gone', `There is no ${path} in what the address answered`);
    }
    current = Array.isArray(current)
      ? current[Number(step)]
      : (current as Record<string, unknown>)[step];
    if (current === undefined) {
      throw new WatchLookError('gone', `There is no ${path} in what the address answered`);
    }
  }
  return current;
}

function jsonReading(value: unknown, part: string | null): Reading {
  const found = jsonAt(value, part);
  if (Array.isArray(found) && found.length > 0 && found.every(isRecord)) {
    return listReading(
      found.slice(0, ITEMS_READ).map((item) => {
        const key = ID_KEYS.find((k) => typeof item[k] === 'string' || typeof item[k] === 'number');
        const data = JSON.stringify(item);
        return {
          id: key === undefined ? data.slice(0, 200) : String(item[key]),
          data: data.length > ITEM_TEXT * 4 ? `${data.slice(0, ITEM_TEXT * 4)}…` : data,
          line: itemLine(item),
        };
      }),
    );
  }
  return reading(jsonLines(found, '', 0).join('\n'));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON value as lines of `path: value`, keys in their own order. */
function jsonLines(value: unknown, prefix: string, depth: number): string[] {
  if (value === null || typeof value !== 'object') {
    const shown = typeof value === 'string' ? value : JSON.stringify(value);
    return [prefix === '' ? String(shown) : `${prefix}: ${shown}`];
  }
  if (depth > 4) return [`${prefix}: ${JSON.stringify(value).slice(0, ITEM_TEXT)}`];
  const entries = Array.isArray(value)
    ? value.slice(0, ITEMS_READ).map((item, i) => [`${prefix}[${i}]`, item] as const)
    : Object.entries(value).map(
        ([key, item]) => [prefix === '' ? key : `${prefix}.${key}`, item] as const,
      );
  return entries.flatMap(([path, item]) => jsonLines(item, path, depth + 1));
}

/** One line for an item of a list: its first few plain fields. */
function itemLine(item: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(item)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      parts.push(`${key}: ${String(value)}`);
    }
    if (parts.length >= 4) break;
  }
  const line = parts.join(' · ');
  return line.length <= ITEM_TEXT ? line : `${line.slice(0, ITEM_TEXT - 1)}…`;
}

function listReading(
  items: readonly { readonly id: string; readonly data: string; readonly line: string }[],
): Reading {
  return reading(
    items.map((item) => item.line).join('\n'),
    items.map((item) => ({ id: item.id, data: item.data })),
  );
}

// ------------------------------------------------------------------- feeds

function decode(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeChar(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeChar(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeChar(code: number): string {
  return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
}

function tag(xml: string, name: string): string {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return match === null ? '' : decode(match[1] ?? '').slice(0, ITEM_TEXT);
}

/** The items of an RSS or Atom feed, newest as the feed orders them; `null` when it has none. */
export function feedItems(
  xml: string,
): { readonly id: string; readonly data: string; readonly line: string }[] | null {
  const blocks = [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)];
  if (blocks.length === 0) return null;
  return blocks.slice(0, ITEMS_READ).map((block) => {
    const body = block[2] ?? '';
    const href = /<link[^>]*href="([^"]+)"/i.exec(body)?.[1] ?? '';
    const title = tag(body, 'title');
    const link = tag(body, 'link') || href;
    const id = tag(body, 'guid') || tag(body, 'id') || link || title;
    const when = tag(body, 'pubDate') || tag(body, 'updated') || tag(body, 'published');
    const summary = tag(body, 'description') || tag(body, 'summary');
    const shown = { title, link, when, summary };
    return { id, data: JSON.stringify(shown), line: title || summary || link };
  });
}

// -------------------------------------------------------------------- HTML

const BLOCK =
  /<\/?(p|div|br|li|tr|h[1-6]|section|article|header|footer|table|ul|ol|dd|dt|td|th)[\s>/]/gi;

/** The readable text of a page's markup: no scripts, styles or tags; blocks on lines of their own. */
export function htmlText(html: string): string {
  const body = /<body[\s>]([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return body
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(BLOCK, '\n$&')
    .split('\n')
    .map((line) => decode(line))
    .filter((line) => line !== '')
    .join('\n');
}

// ------------------------------------------------------------- app tools

/** What a read tool answered, as a reading: a list with ids when it is one, else its text. */
export function toolReading(
  result: CallResult,
  items: readonly { readonly id: string; readonly data: string }[] | null,
): Reading {
  if (result.isError) {
    const text = result.content
      .filter((part) => part.type === 'text')
      .map((part) => (part as { text: string }).text)
      .join(' ')
      .slice(0, 200);
    throw new WatchLookError('other', 'The app’s tool failed', text === '' ? null : text);
  }
  if (items !== null && items.length > 0) {
    return reading(
      items.map((item) => item.data.slice(0, ITEM_TEXT)).join('\n'),
      items.slice(0, ITEMS_READ),
    );
  }
  const text =
    result.structured !== null && result.structured !== undefined
      ? jsonLines(result.structured, '', 0).join('\n')
      : result.content
          .filter((part) => part.type === 'text')
          .map((part) => (part as { text: string }).text)
          .join('\n');
  return reading(text);
}
