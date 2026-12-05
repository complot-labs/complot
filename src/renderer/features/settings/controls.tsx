import type { Language } from '../../../shared/i18n';
import type { SettingKey, SettingValue } from '../../../shared/settings';
import { useLanguage } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import type { ChoiceControl, SettingsControl, SettingsRow } from './section';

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

export function RowControl({
  control,
  labelId,
}: {
  readonly control: SettingsControl;
  readonly labelId: string;
}) {
  if (control.kind === 'custom') return <control.Component labelId={labelId} />;
  return <ChoiceSelect control={control} labelId={labelId} />;
}

function ChoiceSelect({
  control,
  labelId,
}: {
  readonly control: ChoiceControl;
  readonly labelId: string;
}) {
  const value = useSetting(control.setting);
  const language = useLanguage();
  return (
    <select
      aria-labelledby={labelId}
      value={String(value)}
      onChange={(event) => control.apply(event.target.value)}
      className="h-(--control-h) rounded-md bg-inset px-8 text-ui text-ink hairline"
    >
      {control.choices.map((choice) => (
        <option key={choice} value={choice}>
          {control.choiceLabel(choice, language)}
        </option>
      ))}
    </select>
  );
}
