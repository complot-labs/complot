import type { ComponentType } from 'react';
import type { Language } from '../../../shared/i18n';
import type { SettingKey } from '../../../shared/settings';

/** Picks one value of a choice setting. Build it with `choiceRow`. */
export interface ChoiceControl {
  readonly kind: 'choice';
  readonly setting: SettingKey;
  readonly choices: readonly string[];
  readonly choiceLabel: (choice: string, language: Language) => string;
  readonly apply: (choice: string) => void;
}

/** Anything else: a component that edits the setting itself. */
export interface CustomControl {
  readonly kind: 'custom';
  /** `labelId` is the id of the row's label element, for aria-labelledby. */
  readonly Component: ComponentType<{ readonly labelId: string }>;
}

export type SettingsControl = ChoiceControl | CustomControl;

/** One setting in the dialog: a label and the control that edits it. */
export interface SettingsRow {
  readonly id: string;
  readonly label: (language: Language) => string;
  /** Extra words the search box should match, in the given language. */
  readonly keywords?: (language: Language) => readonly string[];
  readonly control: SettingsControl;
}

/** A page of the settings dialog, contributed by one feature. */
export interface SettingsSection {
  readonly id: string;
  readonly label: (language: Language) => string;
  readonly rows: readonly SettingsRow[];
  /**
   * A section that lays itself out (lists, tabs, tests) draws this page in
   * place of its rows; the rows still feed the search.
   */
  readonly Page?: ComponentType;
}
