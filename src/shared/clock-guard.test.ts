import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * A time of day is written by `clockTime()` in i18n.ts and nowhere else. Three formatters
 * once wrote it three ways ("3:45 pm" in a thread, "3:45 PM" in Agents and from the host);
 * this walks the sources and fails on a fourth.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..');

/** What writes a clock by hand: a time style, the locale's own time, or an hour in a format's options. */
const BY_HAND = /\btimeStyle\b|\btoLocaleTimeString\b|\bhour:\s*['"](?:numeric|2-digit)['"]/;

/** Files that read a clock for something that is not a person's eyes. */
const ALLOWED: Readonly<Record<string, string>> = {
  'shared/i18n.ts': 'the one writer',
  'host/agents/schedule.ts': "reads a zone's wall clock as numbers to compute the next run",
  'host/agents/calendar-ics.ts': "reads a calendar's zone as numbers to place its events",
  'host/agents/instructions.ts': 'written for the model, in English, on a 24 hour clock',
  'host/agents/model-date.ts': "a routine's run tells the model today's date, in English",
  'host/device/chrome.ts':
    "runs inside the app under test, as the phone's own status bar clock in the page's language",
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

describe('a time of day has one writer', () => {
  it('finds a clock written by hand', () => {
    expect(
      BY_HAND.test("new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' })"),
    ).toBe(true);
    expect(BY_HAND.test("{ dateStyle: 'medium', timeStyle: 'short' }")).toBe(true);
    expect(BY_HAND.test('date.toLocaleTimeString()')).toBe(true);
    expect(BY_HAND.test("{ month: 'short', day: 'numeric' }")).toBe(false);
    expect(BY_HAND.test('clockTime(at, language)')).toBe(false);
  });

  it('is clockTime() everywhere in the app', () => {
    const found: string[] = [];
    for (const path of sourceFiles(src)) {
      const file = relative(src, path).split(String.fromCharCode(92)).join('/');
      if (file in ALLOWED) continue;
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (BY_HAND.test(line)) found.push(`${file}:${index + 1}  ${line.trim()}`);
        });
    }
    expect(found, 'write a time of day with clockTime() from shared/i18n.ts').toEqual([]);
  });

  it('allows only files that still read a clock', () => {
    for (const file of Object.keys(ALLOWED)) {
      expect(BY_HAND.test(readFileSync(join(src, file), 'utf8')), file).toBe(true);
    }
  });
});
