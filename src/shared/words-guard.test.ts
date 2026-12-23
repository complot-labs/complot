import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGES, type Language } from './i18n';
import { CARDS, GROUP_LABELS, PAGES, ROWS } from './settings-schema';
import type { Words } from './settings-schema/types';
import { settledChoice } from './wording';
import {
  addressesTu,
  checkWords,
  dotsOnACommand,
  repeatsName,
  sample,
  type WordFinding,
  wordCount,
} from './words-guard';

/**
 * Every visible word of the app, walked: each strings table (found by its
 * `defineStrings` call, so a new table is covered the day it is written) and
 * each page, card, row and option of the settings schema. docs/words.md has
 * the rules in prose.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.ts$/.test(name)) out.push(path);
  }
  return out;
}

const tableFiles = sourceFiles(src)
  .filter((path) => path !== join(here, 'i18n.ts'))
  .filter((path) => readFileSync(path, 'utf8').includes('defineStrings('))
  .sort();

type Entry = string | ((...args: never[]) => string);
type Table = Readonly<Record<Language, Readonly<Record<string, Entry>>>>;

function isTable(value: unknown): value is Table {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return LANGUAGES.every(
    (language) => typeof record[language] === 'object' && record[language] !== null,
  );
}

/**
 * Pieces that are only ever drawn after other words, so they start in
 * lowercase on purpose. Each is here with where it lands. Keep the list short:
 * a whole line reads better than a line assembled from pieces.
 */
const FRAGMENTS: ReadonlySet<string> = new Set<string>([
  // "The limit is shared with another tool": the name of a tool nobody could name.
  'host/limits/strings.ts:unknownTool',
  // A notice's second part: "The usage limit was reached · resets 3:45 pm".
  'renderer/features/thread/strings.ts:resets',
  // What was noted of a pull request, after its number: "Pull request #7 · checks failed".
  ...[
    'pullChecksFailed',
    'pullConflicts',
    'pullChangesRequested',
    'pullNotMerged',
    'pullComments',
  ].map((key) => `renderer/features/thread/strings.ts:${key}`),
  // A routine's second line: "Every weekday at 9:00 · next tomorrow at 9:00".
  ...[
    'routineRunning',
    'routineNext',
    'routinePausedPerson',
    'routinePausedFailures',
    'routinePausedAgent',
    'routineFinished',
    'routineAgentPaused',
    'schedBetween',
    'schedOn',
    'schedOnWeekdays',
    'schedOnWeekends',
    'whenNow',
    'whenInMinutes',
    'whenAgoMinutes',
    'whenToday',
    'whenTomorrow',
    'whenYesterday',
    // "Once, el jueves a las 13:06": a day after a verb takes its article.
    'whenDay',
    // "Last run finished 2 min ago".
    'outcomeCompleted',
    'outcomeFailed',
    'outcomeInterrupted',
    'outcomeRunCancelled',
    'outcomeMissed',
    'outcomeSkipped',
    'outcomeNothingNew',
    // The unit after a number field: "every [2] hours".
    'routineHours',
    // The unit after a number field in Settings: "[4000] characters", "[30] min".
    'settingsBudgetUnit',
    'settingsDepthUnit',
    'settingsPerHourUnit',
    'settingsMinutes',
    'settingsTasksUnit',
  ].map((key) => `renderer/features/agents/strings.ts:${key}`),
  // A routine's life and zone after its schedule: "Every day at 9:30 am in New York · until
  // December 13 · paused since yesterday at 6:00 pm", "… · waits until 3:00 am"; the field's
  // next run: "· next tomorrow"; the week strip's today among lowercase Spanish days ("hoy,
  // martes, miércoles").
  ...[
    'untilDate',
    'untilWhen',
    'otherZone',
    'pausedSince',
    'waitsUntilTime',
    'waitsUntilDay',
    'waitsLimit',
    'waitsSignIn',
    'dayToday',
    'dayTomorrow',
    'dayOn',
    'stripToday',
  ].map((key) => `renderer/features/agents/schedule/strings.ts:${key}`),
  // After a routine's name: "Missed “Mail” at 9:00 am", "Missed “Mail” on December 20 at 9:00 am".
  'host/agents/strings.ts:missedAt',
  // The unit after the chief's ceilings in Settings: "[5] a day", "[12] agents", "[4] tasks".
  'renderer/features/agents/chief/strings.ts:settingsPerDayUnit',
  'renderer/features/agents/chief/strings.ts:settingsTeamSizeUnit',
  'renderer/features/agents/goals/strings.ts:settingsAtOnceUnit',
  // After the version: "0.4.1 · development build".
  'renderer/features/settings/pages/strings.ts:development',
  // After a name: "Connected as ada through the gh command line", "Ada approved".
  ...[
    'viaGh',
    'viaGit',
    'viaToken',
    'reviewApproved',
    'reviewChanges',
    'reviewCommented',
    'reviewDismissed',
    // After a count on the pull request's card: "All 4 checks passed · approved by ines".
    'approvedBy',
  ].map((key) => `renderer/features/ship/strings.ts:${key}`),
  // After what was sent: "Sent from pull request #7 · conflicts with main · test".
  'renderer/features/thread/strings.ts:sentConflicts',
  // After a path: "src/app.ts from src/main.ts".
  'renderer/features/ship/strings.ts:renamedFrom',
  // A piece of one line after a percentage: "62 % · resets 3:45 pm".
  'renderer/features/usage/strings.ts:lineResets',
  'renderer/features/usage/strings.ts:underMinute',
  // Inside a sentence about where a voice model runs.
  'renderer/features/voice/strings.ts:graphics',
  'renderer/features/voice/strings.ts:processor',
  // After a count on a routine's line: "12 checks · since 1:10 pm".
  ...['since'].map((key) => `renderer/features/agents/reading/strings.ts:${key}`),
  // After a watch's name on its line: "Harbor City v Rovers · changed · 10:02".
  'renderer/features/agents/reading/strings.ts:changed',
  // The unit after a watch's hourly ceiling: "Wake Ada at most [4] times an hour".
  'renderer/features/agents/catalog/strings.ts:watchPerHourUnit',
  // On the phone: after the pull request ("Pull request #48 · checks passed"), the computer in a
  // sentence before its name is known ("Can’t reach your computer"), and when it was last seen
  // ("Last seen today at 2:05 pm").
  ...[
    'checksPassed',
    'checksRunning',
    'checksFailed',
    'noChecks',
    'yourComputer',
    'todayAt',
    'yesterdayAt',
    'dayAt',
  ].map((key) => `pocket/strings.ts:${key}`),
  // An address written as one types it, as the example in its empty field.
  'renderer/features/agents/catalog/strings.ts:watchAddressHint',
]);

/**
 * The choices of a request, by table. Once one is taken, its line in the thread says it in the
 * past tense (`settledChoice`): each of these has to start with a verb that function knows.
 */
const CHOICES: Readonly<Record<string, readonly string[]>> = {
  'host/agents/strings.ts': ['allow', 'deny', 'allowSiteAlways'],
  'host/browser/strings.ts': ['allow', 'allowForSite', 'deny'],
  'host/ship/strings.ts': ['allow', 'allowAlways', 'deny'],
  'host/sessions/drivers/claude/strings.ts': [
    'allow',
    'allowAlways',
    'allowMode',
    'allowDirectories',
    'deny',
    'planApprove',
    'planKeep',
  ],
  'host/sessions/drivers/codex/strings.ts': [
    'accept',
    'acceptForSession',
    'acceptAlways',
    'networkAllow',
    'networkDeny',
    'decline',
    'cancel',
    'dismiss',
    'sandboxLater',
  ],
  'host/sessions/drivers/demo/strings.ts': [
    'allow',
    'allowSession',
    'allowAlways',
    'deny',
    'denyStop',
  ],
};

/** Prose the app writes into a message for a tool (a hand-off brief): a paragraph keeps its period. */
const PROSE: ReadonlySet<string> = new Set<string>([
  'host/limits/strings.ts:briefNothing',
  // The conversation so far, as a new session of another tool hears it (`limits/transcript.ts`).
  ...[
    'carryIntro',
    'carrySelection',
    'carryFailed',
    'carryRefused',
    'carryMore',
    'carryLeftOut',
    'carryNoRedo',
    // Where a Code thread's work stands: a mark after a file's name, the count after the list.
    'carryFileAdded',
    'carryFileDeleted',
    'carryFilesMore',
  ].map((key) => `host/limits/strings.ts:${key}`),
  // What the chief of staff is told to be and to write, in the person's voice.
  'host/agents/strings.ts:chiefInstructions',
  'host/agents/strings.ts:briefingInstruction',
  // Messages the shipping lane writes to the agent for the person.
  ...[
    // Everything open on a pull request, as one message.
    'intro',
    'conflicts',
    'end',
    // The thread's own folder: conflicts, an operation left half done, a branch that diverged.
    'resolve',
    'resolveIn',
    'finish',
    'finishLeft',
    'sync',
    'mergeBase',
  ].map((key) => `shared/app-message/strings.ts:${key}`),
]);

/**
 * Messages the app writes for the person to send to a tool or an agent (a suggestion, a first
 * message, a brief): written the way a person writes them, so they may address a tú.
 */
const SENT: ReadonlySet<string> = new Set<string>([
  // A new agent's one rule to work by, and the first things the person hands it, by kind of work.
  ...[
    'mail',
    'calendar',
    'money',
    'support',
    'code',
    'prices',
    'news',
    'writing',
    'social',
    'data',
    'travel',
    'study',
    'files',
    'research',
    'any',
    'chief',
  ]
    .flatMap((kind) => [`${kind}Rule`, `${kind}1`, `${kind}2`, `${kind}3`])
    .map((key) => `renderer/features/agents/make/strings.ts:${key}`),
  'host/agents/strings.ts:chiefInstructions',
  'host/agents/strings.ts:briefingInstruction',
  'host/agents/strings.ts:greeting',
  'host/limits/strings.ts:briefNothing',
  'host/limits/strings.ts:briefWait',
  'host/limits/strings.ts:carryIntro',
  'host/limits/strings.ts:carryYou',
  ...['reviewPrompt'].map((key) => `renderer/features/code/strings.ts:${key}`),
  ...[
    // Everything open on a pull request, as one message.
    'intro',
    'conflicts',
    'end',
    // The thread's own folder: conflicts, an operation left half done, a branch that diverged.
    'resolve',
    'resolveIn',
    'finish',
    'finishLeft',
    'sync',
    'mergeBase',
  ].map((key) => `shared/app-message/strings.ts:${key}`),
  ...['firstMessage', 'startNotesDo', 'startProjectDo', 'startResearchDo'].map(
    (key) => `renderer/features/agents/strings.ts:${key}`,
  ),
]);

/**
 * Lines that still address a tú, in files another lane is working in: each is to be rewritten
 * there and taken off this list. Nothing new is added here.
 */
const TU_LEFT: ReadonlySet<string> = new Set<string>([]);

/** What a person types, shown as an example: a command, a pattern, a line of code, an address. */
const LITERALS: ReadonlySet<string> = new Set<string>([
  'renderer/features/agents/strings.ts:routineCron',
  'renderer/features/agents/strings.ts:sitePlaceholder',
  'renderer/features/ship/strings.ts:branchNamePlaceholder',
  'renderer/features/settings/pages/strings.ts:copyPlaceholder',
  'renderer/features/settings/pages/strings.ts:setupPlaceholder',
  'renderer/features/settings/pages/strings.ts:sampleCode',
]);

/**
 * Entries that pick their text by a value of their own (a kind, a status): the values to call
 * them with. An entry that gives no text for any sample fails the guard until it is listed here.
 */
const KEYED: Readonly<Record<string, readonly unknown[]>> = {
  'renderer/features/dock/terminal/strings.ts:problem': [
    'folder',
    'shell',
    'noShell',
    'tooMany',
    'spawn',
    'other',
  ],
};

/** A table entry in every shape it can take: a function is called with samples of each kind. */
function texts(entry: Entry, id: string): string[] {
  if (typeof entry === 'string') return [entry];
  const call = entry as (...args: unknown[]) => string;
  const out = new Set<string>();
  for (const value of [...(KEYED[id] ?? []), sample('Name'), 1, 2, 5]) {
    try {
      const text = call(...Array.from({ length: Math.max(entry.length, 1) }, () => value));
      // No text for one sample (a count of nothing) is not an entry without text.
      if (typeof text === 'string' && text !== '') out.add(text);
    } catch {
      // A number where the entry formats text (or the other way round): the other samples cover it.
    }
  }
  return [...out];
}

interface Problem {
  readonly where: string;
  readonly text: string;
  readonly finding: WordFinding;
}

function problemsOf(where: string, text: string, fragment: boolean): Problem[] {
  return checkWords(text, { fragment }).map((finding) => ({ where, text, finding }));
}

/** One line per broken rule and place: a function entry is tried with several samples. */
function report(problems: readonly Problem[]): string {
  const lines = new Map<string, string>();
  for (const entry of problems) {
    const key = `${entry.where}|${entry.finding.rule}|${entry.finding.at}`;
    if (lines.has(key)) continue;
    lines.set(
      key,
      `${entry.where}: ${entry.finding.rule} "${entry.finding.at}" in "${entry.text}"`,
    );
  }
  return [...lines.values()].join('\n');
}

describe('every strings table', () => {
  // Loading is the slow part and it grows with the app: every table module is compiled once.
  // It is done here, all at once and with its own budget, so the checks below only read.
  const loaded: { name: string; module: Record<string, unknown> }[] = [];
  beforeAll(async () => {
    const modules = await Promise.all(
      tableFiles.map(async (file) => ({
        name: relative(src, file).replaceAll('\\', '/'),
        module: (await import(pathToFileURL(file).href)) as Record<string, unknown>,
      })),
    );
    loaded.push(...modules);
  }, 120_000);

  it('is in a module that holds nothing but words', () => {
    // A table inside a component cannot be loaded here, so it would go unchecked.
    const hidden = tableFiles.filter((path) => !/[\\/]strings\.ts$/.test(path));
    expect(hidden.map((path) => relative(src, path))).toEqual([]);
    expect(tableFiles.length).toBeGreaterThan(30);
  });

  it('follows the rules of writing, in both languages', () => {
    const problems: Problem[] = [];
    let entries = 0;
    expect(loaded.length).toBe(tableFiles.length);
    for (const { name, module } of loaded) {
      const tables = Object.entries(module).filter(([, value]) => isTable(value));
      expect(tables.length, `${name} exports its table`).toBeGreaterThan(0);
      for (const [exported, value] of tables) {
        const table = value as Table;
        for (const key of Object.keys(table.en)) {
          const id = `${name}:${key}`;
          if (LITERALS.has(id) || PROSE.has(id)) continue;
          for (const language of LANGUAGES) {
            const entry = table[language][key];
            const where = `${name} ${exported}.${language}.${key}`;
            if (entry === undefined) {
              problems.push({ where, text: '', finding: { rule: 'empty', at: 'missing' } });
              continue;
            }
            expect(typeof entry, where).toBe(typeof table.en[key]);
            const drawn = texts(entry, id);
            if (drawn.length === 0) {
              problems.push({ where, text: '', finding: { rule: 'empty', at: 'no sample' } });
            }
            for (const text of drawn) {
              entries += 1;
              problems.push(...problemsOf(where, text, FRAGMENTS.has(id)));
            }
          }
        }
        // Spanish holds exactly the keys English holds.
        expect(Object.keys(table.es).sort(), `${name} ${exported}`).toEqual(
          Object.keys(table.en).sort(),
        );
      }
    }
    expect(entries).toBeGreaterThan(1500);
    expect(report(problems)).toBe('');
  });

  it('does not address a tú in Spanish', () => {
    const found: string[] = [];
    const exempt = new Set<string>();
    let checked = 0;
    for (const { name, module } of loaded) {
      for (const [, value] of Object.entries(module).filter(([, entry]) => isTable(entry))) {
        const table = value as Table;
        for (const [key, entry] of Object.entries(table.es)) {
          const id = `${name}:${key}`;
          for (const text of texts(entry, id)) {
            checked += 1;
            const word = addressesTu(text);
            if (word === null) continue;
            if (SENT.has(id) || TU_LEFT.has(id)) exempt.add(id);
            else found.push(`${id}: "${word}" in "${text}"`);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1500);
    expect([...new Set(found)]).toEqual([]);
    // A line that was fixed leaves the list of what is left.
    expect([...TU_LEFT].filter((id) => !exempt.has(id))).toEqual([]);
  });

  it('ends a line in three dots only while something is still working', () => {
    const found: string[] = [];
    let checked = 0;
    for (const { name, module } of loaded) {
      for (const [, value] of Object.entries(module).filter(([, entry]) => isTable(entry))) {
        const table = value as Table;
        for (const language of LANGUAGES) {
          for (const [key, entry] of Object.entries(table[language])) {
            const id = `${name}:${key}`;
            for (const text of texts(entry, id)) {
              checked += 1;
              if (dotsOnACommand(text) !== null) found.push(`${id} (${language}): "${text}"`);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(3000);
    expect([...new Set(found)]).toEqual([]);
  });

  it('says every choice of a request in the past tense once it is taken', () => {
    const missing: string[] = [];
    let checked = 0;
    for (const { name, module } of loaded) {
      if (!name.startsWith('host/')) continue;
      for (const [, value] of Object.entries(module).filter(([, entry]) => isTable(entry))) {
        const table = value as Table;
        for (const key of Object.keys(table.en)) {
          const listed = CHOICES[name]?.includes(key) ?? false;
          // A new choice has to be listed, so that it cannot be left without its past tense.
          if (!listed && /^(allow|deny)/.test(key)) missing.push(`${name}:${key} is not listed`);
          if (!listed) continue;
          for (const language of LANGUAGES) {
            const entry = table[language][key];
            for (const text of entry === undefined ? [] : texts(entry, `${name}:${key}`)) {
              checked += 1;
              const past = settledChoice(text.replace(/⟦|⟧/gu, ''));
              if (past === null) missing.push(`${name}:${key} (${language}): "${text}"`);
            }
          }
        }
      }
    }
    expect(missing).toEqual([]);
    expect(checked).toBeGreaterThan(40);
    // The check can fail: a tool's own sentence has no past tense here.
    expect(settledChoice('Yes, and do not ask again')).toBeNull();
  });

  it('writes the label over what waits by how many rows stand under it', () => {
    // "Requieren atención" over one row is a wrong plural, and "Requiere atención" over three a
    // wrong singular (docs/words.md, section 3): the label over a list is a function of its
    // count. A fixed plural is never right; the fixed singular stays for the state of one thing.
    const fixed: string[] = [];
    let byCount = 0;
    for (const { name, module } of loaded) {
      for (const [, value] of Object.entries(module).filter(([, entry]) => isTable(entry))) {
        const table = value as Table;
        for (const [key, entry] of Object.entries(table.es)) {
          if (typeof entry === 'string') {
            if (entry === 'Requieren atención') fixed.push(`${name} es.${key}: "${entry}"`);
            continue;
          }
          try {
            const over = entry as unknown as (count: number) => unknown;
            if (over(1) === 'Requiere atención' && over(3) === 'Requieren atención') byCount += 1;
          } catch {
            // A line built from other things than a count is not this label.
          }
        }
      }
    }
    expect(fixed).toEqual([]);
    // Each list that had the fixed line keeps the count: the roster, a briefing's card. (Code's
    // sidebar has no such list: a thread that waits says so on its own row. The chief's tile says
    // its count in words and opens no list.)
    expect(byCount).toBeGreaterThanOrEqual(2);
  });

  // A feature that writes its own settings page is outside the schema, where a row's name is
  // held to a few words. Its `settings…` words are names and units; only a tip is a sentence.
  const longNames = (
    namesOf: (table: Table) => string[],
    most: Record<Language, number>,
    under = '',
  ) => {
    const long: string[] = [];
    let names = 0;
    for (const { name, module } of loaded) {
      if (!name.startsWith(under)) continue;
      for (const [, value] of Object.entries(module).filter(([, entry]) => isTable(entry))) {
        const table = value as Table;
        for (const key of namesOf(table)) {
          for (const language of LANGUAGES) {
            const entry = table[language][key];
            if (typeof entry !== 'string') continue;
            names += 1;
            if (wordCount(entry) > most[language])
              long.push(`${name} ${language}.${key}: "${entry}"`);
          }
        }
      }
    }
    return { long, names };
  };

  it('names a settings row in a few words where a feature writes its own page', () => {
    const rowNames = (table: Table): string[] =>
      Object.keys(table.en).filter((key) => key.startsWith('settings') && !key.endsWith('Tip'));
    // Spanish needs an article or a preposition more than English for the same name.
    const { long, names } = longNames(rowNames, { en: 4, es: 5 });
    expect(long).toEqual([]);
    expect(names).toBeGreaterThan(40);
    // The check can fail: a sentence is not a name.
    expect(wordCount('Longest chain of agents messaging agents')).toBeGreaterThan(4);
  });

  it('says that a list of the Agents section is empty in one short line', () => {
    const emptyLines = (table: Table): string[] =>
      Object.keys(table.en).filter((key) => /(Empty|None)$/.test(key));
    const { long, names } = longNames(emptyLines, { en: 6, es: 7 }, 'renderer/features/agents/');
    expect(long).toEqual([]);
    expect(names).toBeGreaterThan(10);
    // The check can fail: an explanation is not that line.
    expect(wordCount('No routines yet. Add one, or ask the agent to suggest one')).toBeGreaterThan(
      6,
    );
  });
});

describe('the settings schema', () => {
  const labels: { where: string; words: Words; name: boolean }[] = [
    ...PAGES.map((page) => ({ where: `page ${page.id}`, words: page.label, name: true })),
    ...CARDS.flatMap((card) =>
      card.label === undefined
        ? []
        : [{ where: `card ${card.page}/${card.id}`, words: card.label, name: true }],
    ),
    ...ROWS.flatMap((row) => {
      const where = `row ${row.page}/${row.id}`;
      const options = row.control.kind === 'choice' ? row.control.options : [];
      return [
        { where, words: row.label, name: true },
        ...(row.tooltip ? [{ where: `${where} tooltip`, words: row.tooltip, name: false }] : []),
        ...(row.helper ? [{ where: `${where} helper`, words: row.helper, name: false }] : []),
        ...options.map((option) => ({
          where: `${where} option ${String(option.value)}`,
          words: option.label,
          name: true,
        })),
        ...options.flatMap((option) =>
          option.helper
            ? [
                {
                  where: `${where} option ${String(option.value)} helper`,
                  words: option.helper,
                  name: false,
                },
              ]
            : [],
        ),
      ];
    }),
  ];

  it('writes every page, card, row and option by the rules, in both languages', () => {
    const problems: Problem[] = [];
    for (const label of labels) {
      for (const language of LANGUAGES) {
        problems.push(...problemsOf(`${label.where} (${language})`, label.words(language), false));
      }
    }
    expect(labels.length).toBeGreaterThan(80);
    expect(report(problems)).toBe('');
  });

  it('ends no command in three dots', () => {
    const found = labels.flatMap((label) =>
      LANGUAGES.filter((language) => dotsOnACommand(label.words(language)) !== null).map(
        (language) => `${label.where} (${language}): "${label.words(language)}"`,
      ),
    );
    expect(found).toEqual([]);
  });

  it('keeps names short: a row is named, not described', () => {
    const long = labels
      .filter((label) => label.name)
      .flatMap((label) =>
        LANGUAGES.map((language) => ({
          where: `${label.where} (${language})`,
          text: label.words(language),
        })),
      )
      // Spanish needs an article or a preposition more than English for the same name.
      .filter((entry) => wordCount(entry.text) > (entry.where.endsWith('(es)') ? 5 : 4));
    expect(long.map((entry) => `${entry.where}: "${entry.text}"`)).toEqual([]);
  });

  it('never says the same thing twice: a row is not named like its card or its page', () => {
    const cardOf = new Map(CARDS.map((card) => [`${card.page}/${card.id}`, card]));
    const pageOf = new Map(PAGES.map((page) => [page.id, page]));
    const twice = ROWS.flatMap((row) =>
      LANGUAGES.flatMap((language) => {
        const name = row.label(language);
        const card = cardOf.get(`${row.page}/${row.card}`)?.label?.(language);
        const page = pageOf.get(row.page)?.label(language).toLowerCase();
        // Under its card a row does not hold the card's name at all; a page's name it may hold.
        return (card !== undefined && repeatsName(name, card)) || name.toLowerCase() === page
          ? [`row ${row.page}/${row.id} (${language}): "${name}" under "${card ?? page}"`]
          : [];
      }),
    );
    expect(twice).toEqual([]);

    // Nor is a navigation item named like the heading of its group, which stands right over it.
    const headed = PAGES.flatMap((page) =>
      LANGUAGES.flatMap((language) => {
        const name = page.label(language);
        const heading = GROUP_LABELS[page.group]?.(language);
        return heading !== undefined &&
          (repeatsName(name, heading) || name.toLowerCase() === heading.toLowerCase())
          ? [`page ${page.id} (${language}): "${name}" under "${heading}"`]
          : [];
      }),
    );
    expect(headed).toEqual([]);
  });
});

describe('the guard itself', () => {
  const rules = (text: string, fragment = false): string[] =>
    checkWords(text, { fragment }).map((finding) => `${finding.rule}:${finding.at}`);

  it('fails a label that starts in lowercase', () => {
    expect(rules('seven day deep')).toEqual(['lowercase-start:seven']);
    expect(rules('resets 3:45 pm')).toEqual(['lowercase-start:resets']);
    expect(rules('¿eliminar el hilo?')).toEqual(['lowercase-start:¿eliminar']);
    expect(rules('in 5 min', true)).toEqual([]);
    expect(rules(`${sample('Name')} is ready`)).toEqual([]);
    expect(rules('5 hours')).toEqual([]);
  });

  it('fails a final period on a single sentence, and keeps it on two', () => {
    expect(rules('No threads yet.')).toEqual(['trailing-period:.']);
    expect(rules('This cannot be undone.')).toEqual(['trailing-period:.']);
    expect(rules('The folder stays. This cannot be undone.')).toEqual([]);
    expect(rules('Reconnecting…')).toEqual([]);
    expect(rules('Se restablece 3:45 p. m.')).toEqual([]);
  });

  it('fails two sentences that drop the last period', () => {
    expect(rules('Not on a branch. Create one to commit')).toEqual(['missing-period:commit']);
    expect(rules('Not on a branch. Create one to commit.')).toEqual([]);
    expect(rules('Updated at 3:45 p. m. today')).toEqual([]);
    expect(rules('Version 0.4.1 is ready')).toEqual([]);
    expect(rules('62 % · resets 3:45 pm')).toEqual([]);
  });

  it('fails shouting and lets acronyms through', () => {
    expect(rules('EXTREMELY dangerous')).toEqual(['all-caps:EXTREMELY']);
    expect(rules('Skips ALL prompts')).toEqual(['all-caps:ALL']);
    expect(rules('Copy the URL of the PR')).toEqual([]);
    expect(rules('A PNG or JPEG file')).toEqual([]);
  });

  it('fails an identifier in visible text', () => {
    expect(rules('Set to acceptEdits')).toEqual(['identifier:acceptEdits']);
    expect(rules('The seven_day_deep window')).toEqual(['identifier:seven_day_deep']);
    expect(rules('Sandbox: workspace-write')).toEqual(['identifier:workspace-write']);
    expect(rules('edit, bash and external_directory ask first')).toEqual([
      'lowercase-start:edit,',
      'identifier:external_directory',
    ]);
    expect(rules('A read-only sign-in')).toEqual([]);
    expect(rules('Run codex login in a terminal')).toEqual([]);
    expect(rules('Open config.toml or https://example.com/a_b')).toEqual([]);
    expect(rules(`Set to ${sample('acceptEdits')}`)).toEqual([]);
  });

  it('fails Title Case and lets proper names through', () => {
    expect(rules('Read Only')).toEqual(['title-case:Only']);
    expect(rules('Bypass Permissions')).toEqual(['title-case:Permissions']);
    expect(rules('Open pull requests on GitHub')).toEqual([]);
    expect(rules('Claude Code is not installed. Install it, then check again.')).toEqual([]);
    expect(rules('Weekly · Opus')).toEqual([]);
    expect(rules('Scan with Expo Go')).toEqual([]);
    expect(rules('Ready to Go')).toEqual(['title-case:Go']);
    expect(rules('Send with Shift+Enter')).toEqual([]);
    expect(rules('Abrir en Configuración')).toEqual([]);
  });

  it('fails a row that holds the name of its card', () => {
    expect(repeatsName('Worktrees folder', 'Worktrees')).toBe(true);
    expect(repeatsName('Browser for Code threads', 'Code threads')).toBe(true);
    expect(repeatsName('Tamaño del texto', 'Texto')).toBe(true);
    expect(repeatsName('Folder', 'Worktrees')).toBe(false);
    // The same check holds a navigation item against the heading of its group.
    expect(repeatsName('Code', 'Code')).toBe(true);
    expect(repeatsName('Git', 'Work')).toBe(false);
    // Whole words only, and in order.
    expect(repeatsName('GitHub', 'Git')).toBe(false);
    expect(repeatsName('Threads of Code', 'Code threads')).toBe(false);
  });

  it('fails Spanish that addresses a tú, and lets the impersonal through', () => {
    expect(addressesTu('Comando copiado. Ejecútalo en una terminal.')).toBe('Ejecútalo');
    expect(addressesTu('Detén el turno antes de deshacer sus cambios')).toBe('Detén');
    expect(addressesTu('Se guarda en tu cuenta')).toBe('tu');
    expect(addressesTu('Reanúdala cuando esté arreglada')).toBe('Reanúdala');
    expect(addressesTu('Detener el turno antes de deshacer sus cambios')).toBeNull();
    expect(addressesTu('Espera respuesta')).toBeNull();
    expect(addressesTu('El título del artículo')).toBeNull();
    expect(addressesTu('Se ejecuta en una terminal')).toBeNull();
  });

  it('fails three dots on a command, and keeps them while something is still working', () => {
    expect(dotsOnACommand('Rename…')).toBe('Rename');
    expect(dotsOnACommand('Elegir quién dirige…')).toBe('Elegir');
    expect(dotsOnACommand('New terminal with...')).toBe('New');
    expect(dotsOnACommand('Creating worktree…')).toBeNull();
    expect(dotsOnACommand('Leyendo la carpeta…')).toBeNull();
    expect(dotsOnACommand(`Downloading ${sample('Name')}…`)).toBeNull();
    expect(dotsOnACommand('Rename')).toBeNull();
  });

  it('fails an empty text', () => {
    expect(rules('  ')).toEqual(['empty:']);
  });
});
