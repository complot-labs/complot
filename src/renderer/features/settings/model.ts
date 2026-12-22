import type { ComponentType } from 'react';
import { LANGUAGES } from '../../../shared/i18n';
import type { SettingKey, SettingsSnapshot } from '../../../shared/settings';
import {
  type CardSpec,
  type ControlSpec,
  isPageId,
  type OptionValue,
  type PageId,
  type PageSpec,
  pageEntry,
  type RowContext,
  type RowSpec,
  rowEntry,
  type SearchEntry,
  type Words,
} from '../../../shared/settings-schema';
import type { RowReset, SettingsRow, SettingsSection } from './section';

/**
 * The dialog's model: the schema's pages, cards and rows together with what
 * features registered, resolved once into the shape the pages are drawn from
 * and the search index is built from.
 */

/** A control drawn by a component: it gets the id of the row's label. */
export type CustomComponent = ComponentType<{ readonly labelId: string }>;
/** A card or a block drawn by a component. */
export type BlockComponent = ComponentType;

export interface ModelRow {
  readonly spec: RowSpec;
  /** The component of a `custom` control. */
  readonly Custom: CustomComponent | null;
  /** Writes a choice of a row registered through `choiceRow` (it converts the value itself). */
  readonly applyChoice: ((value: OptionValue) => void) | null;
  /** The reset of a custom row whose value is more than one setting (`SettingsRow.useReset`). */
  readonly useReset?: () => RowReset | null;
}

export interface ModelCard {
  readonly id: string;
  readonly page: PageId;
  readonly label: Words | null;
  readonly rows: readonly ModelRow[];
  readonly Component: BlockComponent | null;
  readonly visible: ((context: RowContext) => boolean) | null;
}

export interface ModelPage {
  readonly spec: PageSpec;
  readonly cards: readonly ModelCard[];
}

export interface SettingsModel {
  /** Every page of the schema, in order, with whatever fills it (possibly nothing). */
  readonly pages: readonly ModelPage[];
  /** Search entries the registered sections provide for their own interface. */
  readonly sectionEntries: readonly (() => readonly SearchEntry[])[];
}

export interface ModelInput {
  readonly pages: readonly PageSpec[];
  readonly cards: readonly CardSpec[];
  readonly rows: readonly RowSpec[];
  /** Components of the schema's custom controls and cards, by name. */
  readonly controls: Readonly<Record<string, CustomComponent>>;
  readonly blocks: Readonly<Record<string, BlockComponent>>;
  readonly sections: readonly SettingsSection[];
}

/** Section ids of the older registry that are not page ids, and the page each one lives on. */
const SECTION_PAGES: Readonly<Record<string, PageId>> = { composer: 'general' };

function pageOfSection(section: SettingsSection): PageId {
  if (section.page !== undefined) return section.page;
  if (isPageId(section.id)) return section.id;
  return SECTION_PAGES[section.id] ?? 'general';
}

function isLegacyChoice(
  control: SettingsRow['control'],
): control is Extract<SettingsRow['control'], { choices: readonly string[] }> {
  return 'choices' in control;
}

function isCustomComponent(
  control: SettingsRow['control'],
): control is Extract<SettingsRow['control'], { Component: CustomComponent }> {
  return 'Component' in control;
}

function adaptRow(section: SettingsSection, page: PageId, row: SettingsRow): ModelRow {
  const keywords =
    row.keywords === undefined ? undefined : { en: row.keywords('en'), es: row.keywords('es') };
  const base = {
    id: row.id,
    page,
    card: section.id,
    label: row.label,
    ...(keywords === undefined ? {} : { keywords }),
    ...(row.tooltip === undefined ? {} : { tooltip: row.tooltip }),
    ...(row.helper === undefined ? {} : { helper: row.helper }),
    ...(row.visible === undefined ? {} : { visible: row.visible }),
    ...(row.defaultText === undefined ? {} : { defaultText: row.defaultText }),
  };
  const { control } = row;
  if (isLegacyChoice(control)) {
    return {
      spec: {
        ...base,
        setting: control.setting,
        control: {
          kind: 'choice',
          options: control.choices.map((choice) => ({
            value: choice,
            label: (language) => control.choiceLabel(choice, language),
          })),
        },
      },
      Custom: null,
      applyChoice: (value) => control.apply(String(value)),
    };
  }
  if (isCustomComponent(control)) {
    return {
      spec: {
        ...base,
        ...(row.setting === undefined ? {} : { setting: row.setting }),
        control: {
          kind: 'custom',
          component: `${section.id}/${row.id}`,
          ...(control.layout === undefined ? {} : { layout: control.layout }),
        },
      },
      Custom: control.Component,
      applyChoice: null,
      ...(row.useReset === undefined ? {} : { useReset: row.useReset }),
    };
  }
  return {
    spec: {
      ...base,
      ...(row.setting === undefined ? {} : { setting: row.setting }),
      control: control satisfies ControlSpec,
    },
    Custom: null,
    applyChoice: null,
  };
}

interface DraftCard {
  id: string;
  page: PageId;
  label: Words | null;
  rows: ModelRow[];
  Component: BlockComponent | null;
  visible: ((context: RowContext) => boolean) | null;
  last?: boolean;
}

export function buildModel(input: ModelInput): SettingsModel {
  const byPage = new Map<PageId, DraftCard[]>();
  for (const page of input.pages) byPage.set(page.id, []);
  const cardOf = (page: PageId, id: string): DraftCard | undefined =>
    byPage.get(page)?.find((card) => card.id === id);

  for (const card of input.cards) {
    // A card that names a component the build does not have is not drawn at all.
    if (card.component !== undefined && input.blocks[card.component] === undefined) continue;
    byPage.get(card.page)?.push({
      id: card.id,
      page: card.page,
      label: card.label ?? null,
      rows: [],
      Component: card.component === undefined ? null : (input.blocks[card.component] ?? null),
      visible: card.visible ?? null,
      ...(card.last === true ? { last: true } : {}),
    });
  }

  const taken = new Set<SettingKey>();
  for (const row of input.rows) {
    const card = cardOf(row.page, row.card);
    if (card === undefined) continue;
    let Custom: CustomComponent | null = null;
    if (row.control.kind === 'custom') {
      Custom = input.controls[row.control.component] ?? null;
      if (Custom === null) continue;
    }
    if (row.setting !== undefined) taken.add(row.setting);
    card.rows.push({ spec: row, Custom, applyChoice: null });
  }

  const sectionEntries: (() => readonly SearchEntry[])[] = [];
  for (const section of input.sections) {
    const page = pageOfSection(section);
    const cards = byPage.get(page);
    if (cards === undefined) continue;
    // A setting appears once: the schema's row wins over a registered one for the same key.
    const rows = section.rows
      .map((row) => adaptRow(section, page, row))
      .filter((row) => row.spec.setting === undefined || !taken.has(row.spec.setting));
    for (const row of rows) if (row.spec.setting !== undefined) taken.add(row.spec.setting);
    if (rows.length > 0) {
      let card = cardOf(page, section.id);
      if (card === undefined) {
        card = {
          id: section.id,
          page,
          label: section.label,
          rows: [],
          Component: null,
          visible: null,
        };
        cards.push(card);
      }
      const ids = new Set(card.rows.map((row) => row.spec.id));
      for (const row of rows) if (!ids.has(row.spec.id)) card.rows.push(row);
    }
    if (section.Component !== undefined) {
      cards.push({
        id: `${section.id}:own`,
        page,
        label: rows.length > 0 ? null : section.label,
        rows: [],
        Component: section.Component,
        visible: null,
      });
    }
    if (section.entries !== undefined) sectionEntries.push(section.entries);
  }

  const drawn = (page: PageId, last: boolean): DraftCard[] =>
    (byPage.get(page) ?? []).filter(
      (card) => (card.last === true) === last && (card.rows.length > 0 || card.Component !== null),
    );
  return {
    pages: input.pages.map((spec) => ({
      spec,
      cards: [...drawn(spec.id, false), ...drawn(spec.id, true)],
    })),
    sectionEntries,
  };
}

// --------------------------------------------------------------- visibility

export function rowContext(
  settings: SettingsSnapshot,
  facts: Readonly<Record<string, boolean>>,
): RowContext {
  return {
    get: (key) => settings[key],
    has: (fact) => facts[fact] === true,
  };
}

export function rowShown(row: ModelRow, context: RowContext): boolean {
  return row.spec.visible === undefined || row.spec.visible(context);
}

export function cardShown(card: ModelCard, context: RowContext): boolean {
  if (card.visible !== null && !card.visible(context)) return false;
  return card.Component !== null || card.rows.some((row) => rowShown(row, context));
}

/** The pages that have something to show right now, in navigation order. */
export function shownPages(model: SettingsModel, context: RowContext): ModelPage[] {
  return model.pages.filter((page) => page.cards.some((card) => cardShown(card, context)));
}

/** Search entries of every page and row that exists right now. */
export function modelEntries(model: SettingsModel, context: RowContext): SearchEntry[] {
  const entries: SearchEntry[] = [];
  for (const page of shownPages(model, context)) {
    entries.push(pageEntry(page.spec));
    for (const card of page.cards) {
      if (!cardShown(card, context)) continue;
      const cardSpec: CardSpec = {
        id: card.id,
        page: card.page,
        ...(card.label === null ? {} : { label: card.label }),
      };
      for (const row of card.rows) {
        if (rowShown(row, context)) entries.push(rowEntry(row.spec, cardSpec));
      }
    }
  }
  return entries;
}

// ----------------------------------------------------------------- validity

/** What is wrong with the model, for the tests: an empty list means it is sound. */
export function modelProblems(input: ModelInput): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const row of input.rows) {
    const key = `${row.page}/${row.id}`;
    if (seen.has(key)) problems.push(`${key}: the id is used twice`);
    seen.add(key);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(row.id)) problems.push(`${key}: the id is not a slug`);
    if (!input.cards.some((card) => card.page === row.page && card.id === row.card)) {
      problems.push(`${key}: the card "${row.card}" is not declared on its page`);
    }
    for (const language of LANGUAGES) {
      if (row.label(language).trim() === '') problems.push(`${key}: no label in ${language}`);
    }
    if (row.control.kind === 'custom' && input.controls[row.control.component] === undefined) {
      problems.push(`${key}: no component named "${row.control.component}"`);
    }
  }
  for (const card of input.cards) {
    if (card.component !== undefined && input.blocks[card.component] === undefined) {
      problems.push(`${card.page}/${card.id}: no component named "${card.component}"`);
    }
  }
  return problems;
}
