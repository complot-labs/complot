/**
 * The description of the Settings dialog: its pages, the cards on each page
 * and every row. Pages are drawn from it and the search index is built from
 * it, so a row that exists can always be found. Nothing here knows about the
 * interface toolkit: a control is named by its kind, and a custom one by the
 * name of the component that draws it.
 */

import type { Language } from '../i18n';
import type { SettingKey, SettingValue } from '../settings';

/** A piece of text in the language asked for. */
export type Words = (language: Language) => string;

/** Extra words the search matches, in both languages whatever the interface language is. */
export interface Keywords {
  readonly en: readonly string[];
  readonly es: readonly string[];
}

/** The four groups of the navigation, in order. Only `ai` and `code` carry a heading. */
export const PAGE_GROUPS = ['app', 'ai', 'code', 'system'] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];

/** Every page, in navigation order. */
export const PAGE_IDS = [
  'general',
  'appearance',
  'shortcuts',
  'notifications',
  'phone',
  'accounts',
  'models',
  'agents',
  'apps',
  'code',
  'git',
  'terminal',
  'browser',
  'voice',
  'privacy',
  'advanced',
  'about',
] as const;
export type PageId = (typeof PAGE_IDS)[number];

export interface PageSpec {
  readonly id: PageId;
  readonly group: PageGroup;
  /** An icon of the kit, by name. */
  readonly icon: string;
  readonly label: Words;
  readonly keywords?: Keywords;
}

export type OptionValue = string | number | boolean;

export interface OptionSpec {
  readonly value: OptionValue;
  readonly label: Words;
  /**
   * Shown under the row while this value is chosen. Only for a value that
   * grants power or cannot be undone: it says plainly what the value allows.
   */
  readonly helper?: Words;
}

export type ControlSpec =
  | { readonly kind: 'toggle' }
  | {
      readonly kind: 'choice';
      readonly options: readonly OptionSpec[];
      /** `segmented` for two to four short words; `select` otherwise (the default past four). */
      readonly look?: 'segmented' | 'select';
    }
  | {
      readonly kind: 'slider';
      readonly min: number;
      readonly max: number;
      readonly step: number;
      /** How the value reads: `percent` → "100 %", `signed` → "+1", `plain` → "60". */
      readonly readout?: 'percent' | 'signed' | 'plain';
      /** `release` writes the setting when the thumb is let go (a value that moves the page itself). */
      readonly apply?: 'live' | 'release';
    }
  | {
      readonly kind: 'stepper';
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      /** What the number counts, written after it inside the field: "min", "characters". */
      readonly unit?: Words;
    }
  | {
      readonly kind: 'text';
      readonly placeholder?: Words;
      /** Paths, commands, patterns. */
      readonly mono?: boolean;
    }
  | {
      readonly kind: 'custom';
      /** The component that draws the control, by its name in the renderer's table. */
      readonly component: string;
      /** `stack` puts the control under the label, across the card (pickers with previews). */
      readonly layout?: 'inline' | 'stack';
    };

/** What a row's `visible` rule may look at. */
export interface RowContext {
  get<K extends SettingKey>(key: K): SettingValue<K>;
  /** A fact about this machine or this build, by name (`projects`…). Unknown facts are false. */
  has(fact: string): boolean;
}

export interface RowSpec {
  /** Unique within its page; lowercase letters, digits and dashes. Part of the row's link. */
  readonly id: string;
  readonly page: PageId;
  /** The card it sits in (a `CardSpec` of the same page). */
  readonly card: string;
  /** Names the thing. Sentence case, no trailing period. */
  readonly label: Words;
  readonly control: ControlSpec;
  /** The setting the row reads and writes through the settings store. */
  readonly setting?: SettingKey;
  readonly keywords?: Keywords;
  /** The explanation, on hover. */
  readonly tooltip?: Words;
  /** Only for a row that grants power or cannot be undone. */
  readonly helper?: Words;
  /** How the default reads in the reset tooltip, when the control cannot tell by itself. */
  readonly defaultText?: Words;
  /** Dependent rows appear and disappear; they are never shown disabled. */
  readonly visible?: (context: RowContext) => boolean;
}

export interface CardSpec {
  readonly id: string;
  readonly page: PageId;
  /** The subsection label above the card. The first card of a page usually has none. */
  readonly label?: Words;
  /**
   * A component of the renderer, by name. In a card with rows it is drawn
   * inside the card after them; a card without rows is drawn by it alone.
   */
  readonly component?: string;
  /** It closes its page: it stands after the cards features register there. */
  readonly last?: boolean;
  /** The card exists only while this holds (for cards drawn by a component). */
  readonly visible?: (context: RowContext) => boolean;
}

/** `appearance/theme`: a row's address, also the tail of its link. */
export function rowKey(page: PageId, row: string): string {
  return `${page}/${row}`;
}

export function isPageId(value: unknown): value is PageId {
  return typeof value === 'string' && (PAGE_IDS as readonly string[]).includes(value);
}
