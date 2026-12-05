import type { ComponentType } from 'react';
import type { Language } from '../../../shared/i18n';
import type { SettingKey, SettingValue } from '../../../shared/settings';
import type { RowContext, Words } from '../../../shared/settings-schema';
import { setSetting } from '../../lib/settings';
import type { DescribedControl, SettingsRow } from './section';

/** Builders for the rows a feature registers (see `section.ts`). */

interface ChoiceRowOptions<K extends SettingKey> {
  readonly id: string;
  readonly setting: K;
  readonly choices: readonly SettingValue<K>[];
  readonly label: (language: Language) => string;
  readonly choiceLabel: (choice: SettingValue<K>, language: Language) => string;
}

/** A row that picks one value of a choice setting, typed against that setting. */
export function choiceRow<K extends SettingKey>(options: ChoiceRowOptions<K>): SettingsRow {
  const find = (choice: string): SettingValue<K> | undefined =>
    options.choices.find((candidate) => String(candidate) === choice);
  const choiceLabel = (choice: string, language: Language): string => {
    const value = find(choice);
    return value === undefined ? choice : options.choiceLabel(value, language);
  };
  return {
    id: options.id,
    label: options.label,
    setting: options.setting,
    keywords: (language) => options.choices.map((choice) => choiceLabel(String(choice), language)),
    control: {
      kind: 'choice',
      setting: options.setting,
      choices: options.choices.map(String),
      choiceLabel,
      apply: (choice) => {
        const value = find(choice);
        if (value !== undefined) void setSetting(options.setting, value);
      },
    },
  };
}

interface RowExtras {
  readonly id: string;
  readonly label: Words;
  readonly keywords?: (language: Language) => readonly string[];
  readonly tooltip?: Words;
  /** Only for a row that grants power or cannot be undone. */
  readonly helper?: Words;
  readonly visible?: (context: RowContext) => boolean;
}

/**
 * A row the dialog draws by itself: a toggle, a choice, a slider, a stepper
 * or a text field over one setting. The reset glyph and its tooltip come free.
 */
export function settingRow(
  options: RowExtras & { readonly setting: SettingKey; readonly control: DescribedControl },
): SettingsRow {
  return options;
}

/**
 * A row whose control is the feature's own component. Pass `setting` when one
 * setting stands behind it, so the reset glyph can put it back.
 */
export function customRow(
  options: RowExtras & {
    readonly Component: ComponentType<{ readonly labelId: string }>;
    readonly layout?: 'inline' | 'stack';
    readonly setting?: SettingKey;
  },
): SettingsRow {
  const { Component, layout, ...row } = options;
  return {
    ...row,
    control: { kind: 'custom', Component, ...(layout === undefined ? {} : { layout }) },
  };
}
