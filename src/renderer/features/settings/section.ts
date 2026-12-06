import type { ComponentType } from 'react';
import type { Language } from '../../../shared/i18n';
import type { SettingKey } from '../../../shared/settings';
import type {
  ControlSpec,
  PageId,
  RowContext,
  SearchEntry,
  Words,
} from '../../../shared/settings-schema';

/**
 * What a feature adds to Settings: one `SettingsSection`, registered with one
 * line in `registries/settings-sections.ts`. A section is a card of rows on a
 * page, and optionally a piece of interface under it (a list to manage, a
 * panel of downloads). The page appears in the dialog once something fills it.
 *
 *   export const voiceSection: SettingsSection = {
 *     id: 'voice',                       // the page with the same id
 *     label: (language) => voiceStrings[language].dictation,
 *     rows: [
 *       settingRow({ id: 'push-to-talk', setting: 'voice.pushToTalk',
 *                    label: …, control: { kind: 'toggle' } }),
 *     ],
 *     Component: VoiceSettings,          // drawn under the rows
 *   };
 *
 * Rows are found by the search as soon as they are registered, and
 * `openSettings('voice', 'push-to-talk')` lands on one.
 */
export interface SettingsSection {
  /** Also the id of the card. Without `page`, the page with this id; unknown ids land on General. */
  readonly id: string;
  readonly page?: PageId;
  /** The label above the card. */
  readonly label: Words;
  readonly rows: readonly SettingsRow[];
  /** Interface of the feature's own, drawn on the page after the rows. */
  readonly Component?: ComponentType;
  /** Search entries for what `Component` shows (names of things it lists). */
  readonly entries?: () => readonly SearchEntry[];
}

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
  /** `stack` puts the control under the label, across the card. */
  readonly layout?: 'inline' | 'stack';
}

/** A control the dialog draws by itself from its description (toggle, choice, slider, stepper, text). */
export type DescribedControl = Exclude<ControlSpec, { kind: 'custom' }>;

export type SettingsControl = ChoiceControl | CustomControl | DescribedControl;

/** One setting in the dialog: a label and the control that edits it. */
export interface SettingsRow {
  /** Unique within the page; lowercase letters, digits and dashes. */
  readonly id: string;
  readonly label: Words;
  /** Extra words the search should match, in the given language. */
  readonly keywords?: (language: Language) => readonly string[];
  readonly control: SettingsControl;
  /**
   * The setting a described control reads and writes; also what the reset glyph resets. A custom
   * control that edits one setting names it here to get the same reset.
   */
  readonly setting?: SettingKey;
  /** The default in words, for the reset glyph's tooltip of a custom row that names its setting. */
  readonly defaultText?: Words;
  /**
   * The reset of a custom row whose value is more than one setting: what it puts back, or `null`
   * while the value is its default (the glyph exists only then). A hook, called while it is drawn.
   */
  readonly useReset?: () => RowReset | null;
  /** The explanation, on hover. */
  readonly tooltip?: Words;
  /** Only for a row that grants power or cannot be undone. */
  readonly helper?: Words;
  /** Dependent rows appear and disappear; they are never shown disabled. */
  readonly visible?: (context: RowContext) => boolean;
}

/** What a custom row's reset glyph does, and the default it says in its tooltip. */
export interface RowReset {
  readonly reset: () => void;
  /** "Reset to Ctrl+M · Auto". */
  readonly defaultText: string;
}
