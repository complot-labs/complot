import { useEffect, useRef, useState } from 'react';
import type { Language } from '../../../shared/i18n';
import {
  defaultSettings,
  type SettingKey,
  type SettingsSnapshot,
  type SettingValue,
} from '../../../shared/settings';
import type { ControlSpec, OptionSpec, OptionValue, PageId } from '../../../shared/settings-schema';
import { useLanguage, useStrings } from '../../lib/i18n';
import { resetSetting, setSetting, useSetting } from '../../lib/settings';
import { Input, Segmented, Select, SettingsRow, Slider, Stepper, Switch } from '../../ui';
import type { ModelRow } from './model';
import { pushEscapeLayer } from './runtime';
import type { RowReset } from './section';
import { settingsStrings } from './strings';

/** The DOM id of a row: what `openSettings(page, row)` scrolls to, focuses and pulses. */
export function rowDomId(page: PageId, row: string): string {
  return `settings-row-${page}-${row}`;
}

const DEFAULTS = defaultSettings();

function sameValue(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
}

function write(key: SettingKey, value: unknown): void {
  // The schema pairs each control with a setting of the right type; the host validates the write.
  void setSetting(key, value as SettingValue<typeof key>);
}

type Strings = (typeof settingsStrings)[Language];

/** How a slider or a stepper value reads. */
export function readout(control: Extract<ControlSpec, { kind: 'slider' }>, value: number): string {
  if (control.readout === 'percent') return `${value} %`;
  if (control.readout === 'signed') return value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0';
  return String(value);
}

function optionOf(options: readonly OptionSpec[], value: unknown): OptionSpec | undefined {
  return options.find((option) => String(option.value) === String(value));
}

/** The default in words, for the reset tooltip. */
function defaultWords(row: ModelRow, language: Language, s: Strings): string | undefined {
  const { spec } = row;
  if (spec.defaultText !== undefined) return spec.defaultText(language);
  if (spec.setting === undefined) return undefined;
  const value = DEFAULTS[spec.setting];
  const { control } = spec;
  switch (control.kind) {
    case 'toggle':
      return value === true ? s.on : s.off;
    case 'choice':
      return optionOf(control.options, value)?.label(language);
    case 'slider':
      return typeof value === 'number' ? readout(control, value) : undefined;
    case 'stepper':
      return control.unit === undefined ? String(value) : `${value} ${control.unit(language)}`;
    case 'text':
      return typeof value === 'string' && value !== '' ? value : s.empty;
    default:
      return undefined;
  }
}

export interface RowViewProps {
  readonly row: ModelRow;
}

/** One row of the schema: its label, its control, the reset glyph, the tooltip and the helper. */
export function RowView({ row }: RowViewProps) {
  const { spec } = row;
  if (spec.setting !== undefined) return <SettingRow row={row} setting={spec.setting} />;
  return row.useReset === undefined ? (
    <PlainRow row={row} reset={null} />
  ) : (
    <OwnResetRow row={row} useReset={row.useReset} />
  );
}

/** A custom row whose value is more than one setting: its own reset, drawn like any other. */
function OwnResetRow({
  row,
  useReset,
}: RowViewProps & { readonly useReset: NonNullable<ModelRow['useReset']> }) {
  return <PlainRow row={row} reset={useReset()} />;
}

function PlainRow({ row, reset }: RowViewProps & { readonly reset: RowReset | null }) {
  const language = useLanguage();
  const { spec } = row;
  if (row.Custom === null) return null;
  const Custom = row.Custom;
  return (
    <SettingsRow
      id={rowDomId(spec.page, spec.id)}
      label={spec.label(language)}
      {...(spec.tooltip === undefined ? {} : { tip: spec.tooltip(language) })}
      {...(spec.helper === undefined ? {} : { helper: spec.helper(language) })}
      {...(reset === null ? {} : { onReset: reset.reset, defaultText: reset.defaultText })}
      {...(spec.control.kind === 'custom' && spec.control.layout === 'stack'
        ? { layout: 'stack' as const }
        : {})}
    >
      {(labelId) => <Custom labelId={labelId} />}
    </SettingsRow>
  );
}

function SettingRow({ row, setting }: RowViewProps & { readonly setting: SettingKey }) {
  const s = useStrings(settingsStrings);
  const language = useLanguage();
  const value = useSetting(setting);
  const { spec } = row;
  const changed = !sameValue(value, DEFAULTS[setting]);
  const words = changed ? defaultWords(row, language, s) : undefined;
  const optionHelper =
    spec.control.kind === 'choice' ? optionOf(spec.control.options, value)?.helper : undefined;
  const helper = optionHelper ?? spec.helper;
  const stack = spec.control.kind === 'custom' && spec.control.layout === 'stack';

  return (
    <SettingsRow
      id={rowDomId(spec.page, spec.id)}
      label={spec.label(language)}
      {...(spec.tooltip === undefined ? {} : { tip: spec.tooltip(language) })}
      {...(helper === undefined ? {} : { helper: helper(language) })}
      {...(changed ? { onReset: () => void resetSetting(setting) } : {})}
      {...(words === undefined ? {} : { defaultText: words })}
      {...(stack ? { layout: 'stack' as const } : {})}
    >
      {(labelId) => <Control row={row} setting={setting} value={value} labelId={labelId} />}
    </SettingsRow>
  );
}

interface ControlProps {
  readonly row: ModelRow;
  readonly setting: SettingKey;
  readonly value: SettingsSnapshot[SettingKey];
  readonly labelId: string;
}

function Control({ row, setting, value, labelId }: ControlProps) {
  const language = useLanguage();
  const { control } = row.spec;
  switch (control.kind) {
    case 'custom':
      return row.Custom === null ? null : <row.Custom labelId={labelId} />;
    case 'toggle':
      return (
        <Switch
          labelledBy={labelId}
          checked={value === true}
          onCheckedChange={(next) => write(setting, next)}
        />
      );
    case 'choice':
      return (
        <ChoiceControl
          options={control.options}
          look={control.look}
          value={value as OptionValue}
          labelId={labelId}
          label={row.spec.label(language)}
          onPick={(next) =>
            row.applyChoice === null ? write(setting, next) : row.applyChoice(next)
          }
        />
      );
    case 'slider':
      return (
        <SliderControl
          control={control}
          value={typeof value === 'number' ? value : control.min}
          labelId={labelId}
          onCommit={(next) => write(setting, next)}
        />
      );
    case 'stepper':
      return (
        <Stepper
          labelledBy={labelId}
          value={typeof value === 'number' ? value : control.min}
          min={control.min}
          max={control.max}
          {...(control.step === undefined ? {} : { step: control.step })}
          {...(control.unit === undefined ? {} : { unit: control.unit(language) })}
          onValueChange={(next) => write(setting, next)}
        />
      );
    case 'text':
      return (
        <TextControl
          value={typeof value === 'string' ? value : ''}
          labelId={labelId}
          mono={control.mono === true}
          {...(control.placeholder === undefined
            ? {}
            : { placeholder: control.placeholder(language) })}
          onCommit={(next) => write(setting, next)}
        />
      );
  }
}

/** Segments for a few short words, a menu otherwise. */
const SEGMENTED_MAX = 4;

interface ChoiceControlProps {
  readonly options: readonly OptionSpec[];
  readonly look: 'segmented' | 'select' | undefined;
  readonly value: OptionValue;
  readonly labelId: string;
  readonly label: string;
  readonly onPick: (value: OptionValue) => void;
}

function ChoiceControl({ options, look, value, labelId, label, onPick }: ChoiceControlProps) {
  const language = useLanguage();
  // A stored value the list does not carry (set elsewhere) still shows, as itself.
  const all =
    optionOf(options, value) === undefined
      ? [...options, { value, label: () => String(value) }]
      : options;
  const pick = (id: string): void => {
    const option = all.find((candidate) => String(candidate.value) === id);
    if (option !== undefined) onPick(option.value);
  };
  const segmented = look === 'segmented' || (look === undefined && all.length <= SEGMENTED_MAX);
  if (segmented) {
    return (
      <Segmented
        label={label}
        value={String(value)}
        onValueChange={pick}
        options={all.map((option) => ({
          value: String(option.value),
          label: option.label(language),
        }))}
      />
    );
  }
  return (
    <Select
      labelledBy={labelId}
      value={String(value)}
      onValueChange={pick}
      options={all.map((option) => ({
        value: String(option.value),
        label: option.label(language),
      }))}
    />
  );
}

interface SliderControlProps {
  readonly control: Extract<ControlSpec, { kind: 'slider' }>;
  readonly value: number;
  readonly labelId: string;
  readonly onCommit: (value: number) => void;
}

function SliderControl({ control, value, labelId, onCommit }: SliderControlProps) {
  // While the thumb is held the slider shows where it is; the setting follows
  // at once, or on release for a value that would move the page under the pointer.
  const [held, setHeld] = useState<number | null>(null);
  const live = control.apply !== 'release';
  return (
    <div className="settings-slider">
      <Slider
        labelledBy={labelId}
        value={held ?? value}
        min={control.min}
        max={control.max}
        step={control.step}
        format={(current) => readout(control, current)}
        onValueChange={(next) => {
          setHeld(next);
          if (live) onCommit(next);
        }}
        onValueCommitted={(next) => {
          setHeld(null);
          onCommit(next);
        }}
      />
    </div>
  );
}

interface TextControlProps {
  readonly value: string;
  readonly labelId: string;
  readonly mono: boolean;
  /** Room for a path. */
  readonly wide?: boolean;
  readonly placeholder?: string;
  readonly onCommit: (value: string) => void;
}

/** Writes when the field is left or Enter is pressed; Escape puts the text back first. */
export function TextControl({
  value,
  labelId,
  mono,
  wide,
  placeholder,
  onCommit,
}: TextControlProps) {
  const [draft, setDraft] = useState(value);
  const dirty = draft !== value;
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
    setDraft(value);
  }, [value]);
  // An edit in progress is a layer of its own: Escape undoes it before anything else.
  useEffect(() => (dirty ? pushEscapeLayer(() => setDraft(latest.current)) : undefined), [dirty]);
  const commit = (): void => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
    else setDraft(value);
  };
  return (
    <Input
      size={28}
      aria-labelledby={labelId}
      value={draft}
      placeholder={placeholder}
      fieldClassName={wide ? 'settings-field-wide' : 'settings-field'}
      className={mono ? 'font-code' : undefined}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}
