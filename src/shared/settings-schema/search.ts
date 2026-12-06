/**
 * The search of Settings. One index holds every page, every row and whatever
 * live entries the interface adds (shortcuts, model names, account labels);
 * the dialog and the command palette query the same one.
 *
 * Matching ignores case and accents, and looks at both languages whatever the
 * interface language is. Every word typed must be found. An exact match comes
 * before a match at the start, then at the start of a word, then inside one.
 */

import { LANGUAGES, type Language } from '../i18n';
import { GROUP_LABELS, PAGES } from './pages';
import type { CardSpec, PageId, PageSpec, RowSpec, Words } from './types';

export interface SearchEntry {
  /** Unique in the index: `appearance`, `appearance/theme`, `shortcuts/shell.toggleSidebar`… */
  readonly key: string;
  readonly kind: 'page' | 'row' | 'shortcut' | 'live';
  readonly page: PageId;
  /** The row to land on; `null` opens the page. */
  readonly row: string | null;
  /** What the result line shows. */
  readonly title: Words;
  /** Other texts that may match, the same in every language: a tool's own words, a path. */
  readonly terms?: readonly string[];
  /**
   * Other texts that may match, by language: keywords, option labels, the card's name. Every
   * language is searched; when two match alike, the one in the interface language is shown.
   */
  readonly termsIn?: Readonly<Record<Language, readonly string[]>>;
  /** A shortcut's keys (`Ctrl+K`): matched, and shown as keycaps. */
  readonly keys?: string;
}

export type Range = readonly [start: number, end: number];

export interface SearchHit {
  readonly entry: SearchEntry;
  /** The title in the language asked for. */
  readonly title: string;
  /** The parts of the title to emphasize. */
  readonly ranges: readonly Range[];
  /** The text that matched when the title did not: an option, a keyword, the other language. */
  readonly via: { readonly text: string; readonly ranges: readonly Range[] } | null;
  /** Lower is better. */
  readonly score: number;
}

export interface SearchGroup {
  readonly page: PageId;
  /**
   * The page's own hit, when the page itself matched: it is the group's heading, so the page is
   * listed once. `null`: the heading is the page's name, a label and not a result.
   */
  readonly head: SearchHit | null;
  /** The rest of what matched on the page: rows, shortcuts, live entries. */
  readonly hits: readonly SearchHit[];
}

// ------------------------------------------------------------------ folding

const MARKS = /\p{Diacritic}/gu;

/** Lowercase and without accents: `Translúcida` → `translucida`. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(MARKS, '').toLowerCase();
}

interface Folded {
  readonly text: string;
  /** For each character of `text`, its index in the original. */
  readonly at: readonly number[];
}

/** Folds character by character, so a match can be mapped back onto the original. */
function foldWithMap(original: string): Folded {
  let text = '';
  const at: number[] = [];
  let index = 0;
  for (const char of original) {
    const folded = fold(char);
    for (let i = 0; i < folded.length; i++) at.push(index);
    text += folded;
    index += char.length;
  }
  return { text, at };
}

/** The words of a query, folded. */
export function queryWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

// ----------------------------------------------------------------- matching

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}]/u.test(char);

/**
 * 0 exact · 1 at the start · 2 at the start of a word · 3 inside a word · null no match.
 * A single letter is found at the start of a word only: inside one it says nothing
 * (`b` is the B of `Ctrl+B`, not a letter of every other name).
 */
export function matchClass(text: string, word: string): 0 | 1 | 2 | 3 | null {
  if (word === '') return null;
  if (text === word) return 0;
  if (text.startsWith(word)) return 1;
  let from = text.indexOf(word, 1);
  let inside = false;
  while (from !== -1) {
    if (!isWordChar(text[from - 1])) return 2;
    inside = true;
    from = text.indexOf(word, from + 1);
  }
  return inside && word.length > 1 ? 3 : null;
}

/** Where `word` sits in `text`, preferring the start of a word. */
function locate(text: string, word: string): number {
  let inside = -1;
  let from = text.indexOf(word);
  while (from !== -1) {
    if (from === 0 || !isWordChar(text[from - 1])) return from;
    if (inside === -1) inside = from;
    from = text.indexOf(word, from + 1);
  }
  return word.length > 1 ? inside : -1;
}

/** The ranges of `original` that the words cover, merged and in order. */
export function highlight(original: string, words: readonly string[]): Range[] {
  const folded = foldWithMap(original);
  const found: [number, number][] = [];
  for (const word of words) {
    const start = locate(folded.text, word);
    if (start === -1) continue;
    const first = folded.at[start] ?? 0;
    const lastChar = folded.at[start + word.length - 1] ?? first;
    // The end is the end of the last original character the match touches.
    const next = folded.at.find((at) => at > lastChar);
    found.push([first, next ?? original.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last !== undefined && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

/** How well one text answers all the words: `null` unless every word is in it. */
function textScore(text: string, words: readonly string[], whole: string): number | null {
  if (text === whole) return 0;
  if (text.startsWith(whole)) return 1;
  let worst = 2;
  for (const word of words) {
    const rank = matchClass(text, word);
    if (rank === null) return null;
    worst = Math.max(worst, rank);
  }
  return worst;
}

// -------------------------------------------------------------------- index

interface Term {
  readonly text: string;
  readonly folded: string;
}

interface Prepared {
  readonly entry: SearchEntry;
  readonly order: number;
  /** Title per language, original and folded. */
  readonly titles: Readonly<Record<Language, Term>>;
  /** The terms in the order they are tried under each interface language: its own first. */
  readonly terms: Readonly<Record<Language, readonly Term[]>>;
  /** The page's name in every language, folded: it helps a word match, never alone. */
  readonly pageNames: readonly string[];
}

export interface SearchIndex {
  readonly prepared: readonly Prepared[];
}

const pageNames = new Map<PageId, readonly string[]>();

function namesOf(page: PageId): readonly string[] {
  let names = pageNames.get(page);
  if (names === undefined) {
    const spec = PAGES.find((candidate) => candidate.id === page);
    names = spec === undefined ? [] : LANGUAGES.map((language) => fold(spec.label(language)));
    pageNames.set(page, names);
  }
  return names;
}

export function buildIndex(entries: readonly SearchEntry[]): SearchIndex {
  const seen = new Set<string>();
  const prepared: Prepared[] = [];
  entries.forEach((entry, order) => {
    if (seen.has(entry.key)) return;
    seen.add(entry.key);
    const titles = Object.fromEntries(
      LANGUAGES.map((language) => {
        const text = entry.title(language);
        return [language, { text, folded: fold(text) }];
      }),
    ) as Prepared['titles'];
    const prepare = (texts: readonly string[]): Term[] =>
      texts.filter((text) => text.trim() !== '').map((text) => ({ text, folded: fold(text) }));
    const shared = prepare([
      ...(entry.terms ?? []),
      ...(entry.keys === undefined ? [] : keyTerms(entry.keys)),
    ]);
    const terms = Object.fromEntries(
      LANGUAGES.map((language) => [
        language,
        [
          ...prepare(entry.termsIn?.[language] ?? []),
          ...shared,
          ...LANGUAGES.filter((other) => other !== language).flatMap((other) =>
            prepare(entry.termsIn?.[other] ?? []),
          ),
        ],
      ]),
    ) as unknown as Prepared['terms'];
    prepared.push({ entry, order, titles, terms, pageNames: namesOf(entry.page) });
  });
  return { prepared };
}

/** `Ctrl+Shift+K` is found by `ctrl+shift+k`, `ctrl shift k` and `shift k`. */
function keyTerms(keys: string): string[] {
  const spaced = keys.endsWith('++')
    ? `${keys.slice(0, -2).split('+').join(' ')} +`
    : keys.split('+').join(' ');
  return [keys, spaced];
}

const KIND_ORDER: Readonly<Record<SearchEntry['kind'], number>> = {
  page: 0,
  row: 1,
  shortcut: 2,
  live: 3,
};

/** Every entry the query finds, best first. An empty query finds nothing. */
export function search(index: SearchIndex, query: string, language: Language): SearchHit[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const whole = words.join(' ');
  const hits: { hit: SearchHit; order: number }[] = [];

  for (const item of index.prepared) {
    const shown = item.titles[language];
    const terms = item.terms[language];
    let best: number | null = null;
    let via: Term | null = null;

    // One text that holds every word: the title in this language, then in the
    // others, then the terms.
    const own = textScore(shown.folded, words, whole);
    if (own !== null) best = own * 10;
    for (const other of LANGUAGES) {
      if (other === language) continue;
      const title = item.titles[other];
      const score = textScore(title.folded, words, whole);
      if (score !== null && (best === null || score * 10 + 1 < best)) {
        best = score * 10 + 1;
        via = title;
      }
    }
    for (const term of terms) {
      const score = textScore(term.folded, words, whole);
      if (score !== null && (best === null || score * 10 + 2 < best)) {
        best = score * 10 + 2;
        via = term;
      }
    }

    // Or the words are spread over its texts and its page's name, as long as
    // one of them is its own ("git name", "apariencia fuente").
    if (best === null) {
      let worst = 0;
      let ownWords = 0;
      let spreadVia: Term | null = null;
      let matched = true;
      for (const word of words) {
        let rank = matchClass(shown.folded, word);
        let from: Term | null = null;
        for (const other of LANGUAGES) {
          if (other === language) continue;
          const candidate = matchClass(item.titles[other].folded, word);
          if (candidate !== null && (rank === null || candidate < rank)) {
            rank = candidate;
            from = item.titles[other];
          }
        }
        for (const term of terms) {
          const candidate = matchClass(term.folded, word);
          if (candidate !== null && (rank === null || candidate < rank)) {
            rank = candidate;
            from = term;
          }
        }
        if (rank !== null) {
          ownWords++;
          if (from !== null && spreadVia === null) spreadVia = from;
        } else {
          for (const name of item.pageNames) {
            const candidate = matchClass(name, word);
            if (candidate !== null && (rank === null || candidate < rank)) rank = candidate;
          }
        }
        if (rank === null) {
          matched = false;
          break;
        }
        worst = Math.max(worst, rank);
      }
      if (matched && ownWords > 0) {
        best = 50 + worst * 10;
        via = spreadVia;
      }
    }

    if (best === null) continue;
    const ranges = highlight(shown.text, words);
    const showVia = via !== null && ranges.length === 0 && via.text !== shown.text;
    hits.push({
      order: item.order,
      hit: {
        entry: item.entry,
        title: shown.text,
        ranges,
        via:
          showVia && via !== null ? { text: via.text, ranges: highlight(via.text, words) } : null,
        score: best,
      },
    });
  }

  hits.sort(
    (a, b) =>
      a.hit.score - b.hit.score ||
      KIND_ORDER[a.hit.entry.kind] - KIND_ORDER[b.hit.entry.kind] ||
      a.order - b.order,
  );
  return hits.map((item) => item.hit);
}

/**
 * The hits by page; pages in the order of their best hit, so the first hit overall comes first.
 * A page that matched heads its own group instead of standing as a line under its own name.
 */
export function groupHits(hits: readonly SearchHit[]): SearchGroup[] {
  const groups = new Map<PageId, { head: SearchHit | null; hits: SearchHit[] }>();
  for (const hit of hits) {
    let group = groups.get(hit.entry.page);
    if (group === undefined) {
      group = { head: null, hits: [] };
      groups.set(hit.entry.page, group);
    }
    if (hit.entry.kind === 'page' && group.head === null) group.head = hit;
    else group.hits.push(hit);
  }
  return [...groups].map(([page, group]) => ({ page, head: group.head, hits: group.hits }));
}

/** The lines of the results in the order they are drawn: each group's head, then its hits. */
export function resultLines(groups: readonly SearchGroup[]): SearchHit[] {
  return groups.flatMap((group) =>
    group.head === null ? group.hits : [group.head, ...group.hits],
  );
}

// ------------------------------------------------------- entries of the schema

function inEachLanguage(of: (language: Language) => string[]): Record<Language, string[]> {
  return Object.fromEntries(LANGUAGES.map((language) => [language, of(language)])) as Record<
    Language,
    string[]
  >;
}

export function pageEntry(page: PageSpec): SearchEntry {
  const group = GROUP_LABELS[page.group];
  return {
    key: page.id,
    kind: 'page',
    page: page.id,
    row: null,
    title: page.label,
    termsIn: inEachLanguage((language) => [
      ...(page.keywords?.[language] ?? []),
      ...(group === undefined ? [] : [group(language)]),
    ]),
  };
}

export function rowEntry(row: RowSpec, card: CardSpec | undefined): SearchEntry {
  const options = row.control.kind === 'choice' ? row.control.options : [];
  return {
    key: `${row.page}/${row.id}`,
    kind: 'row',
    page: row.page,
    row: row.id,
    title: row.label,
    termsIn: inEachLanguage((language) => [
      ...options.map((option) => option.label(language)),
      ...(row.keywords?.[language] ?? []),
      ...(card?.label === undefined ? [] : [card.label(language)]),
    ]),
  };
}
