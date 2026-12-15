import { type ChangeEvent, useMemo } from 'react';
import type { AccentPreference, ThemePreference } from '../../../../shared/appearance';
import { ACCENTS, THEMES } from '../../../../shared/appearance';
import { schemaStrings } from '../../../../shared/settings-schema';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { onAccent } from '../../../styles/appearance-model';
import { isFontInstalled } from '../../../styles/theme';
import { Icon } from '../../../ui';
import { motifStrings } from '../../motif/strings';
import { TextControl } from '../RowView';
import { Picker } from './Picker';
import { appearancePageStrings as strings } from './strings';

interface RowProps {
  readonly labelId: string;
}

/** A window in miniature, painted in one mode's own colors. */
function ThemePreview({ mode }: { readonly mode: 'dark' | 'light' }) {
  return (
    <span className="settings-theme" data-mode={mode} aria-hidden="true">
      <span className="settings-theme-side">
        <i />
        <i />
        <i />
      </span>
      <span className="settings-theme-main">
        <i />
        <i />
        <i />
        <span className="settings-theme-box">
          <b />
        </span>
      </span>
    </span>
  );
}

/** Theme: three windows in miniature. System shows both, cut along the diagonal. */
export function ThemeControl({ labelId }: RowProps) {
  const s = useStrings(schemaStrings);
  const value = useSetting('appearance.theme');
  const names: Record<ThemePreference, string> = {
    system: s.themeSystem,
    dark: s.themeDark,
    light: s.themeLight,
  };
  return (
    <Picker
      fill
      labelledBy={labelId}
      value={value}
      onChange={(next) => void setSetting('appearance.theme', next)}
      options={THEMES.map((theme) => ({
        value: theme,
        label: names[theme],
        preview:
          theme === 'system' ? (
            <span className="settings-theme-split">
              <ThemePreview mode="dark" />
              <ThemePreview mode="light" />
            </span>
          ) : (
            <ThemePreview mode={theme} />
          ),
      }))}
    />
  );
}

/** Accent: no color at all, seven colors, or one of the person's own. */
export function AccentControl({ labelId }: RowProps) {
  const s = useStrings(strings);
  const m = useStrings(motifStrings);
  const value = useSetting('appearance.accent');
  const custom = useSetting('appearance.accentColor');
  const names: Record<AccentPreference, string> = {
    mono: 'Mono',
    blue: m.colorBlue,
    violet: m.colorViolet,
    green: m.colorGreen,
    amber: m.colorAmber,
    coral: m.colorCoral,
    rose: m.colorRose,
    teal: m.colorTeal,
    custom: s.customColor,
  };
  const onCustom = (event: ChangeEvent<HTMLInputElement>): void => {
    void setSetting('appearance.accentColor', event.target.value);
    if (value !== 'custom') void setSetting('appearance.accent', 'custom');
  };
  return (
    <Picker
      look="swatch"
      labelledBy={labelId}
      value={value}
      onChange={(next) => void setSetting('appearance.accent', next)}
      options={ACCENTS.filter((accent) => accent !== 'custom').map((accent) => ({
        value: accent,
        label: names[accent],
        preview: <span className="settings-swatch" data-accent={accent} />,
      }))}
    >
      <label
        className="settings-pick settings-pick-custom"
        data-checked={value === 'custom' ? '' : undefined}
        title={s.customColor}
      >
        <span className="settings-pick-frame">
          <span className="settings-swatch" data-accent="custom" style={{ color: custom }}>
            {/* Black or white, whichever reads on the color chosen. */}
            <Icon name="plus" size={12} style={{ color: onAccent(custom) }} />
          </span>
        </span>
        <input type="color" aria-label={s.customColor} value={custom} onChange={onCustom} />
      </label>
    </Picker>
  );
}

/** The name of an installed font. A name this computer does not have says so. */
export function FontFamilyControl({ labelId }: RowProps) {
  const s = useStrings(strings);
  const placeholder = useStrings(schemaStrings).fontFamilyPlaceholder;
  const family = useSetting('appearance.fontFamily');
  const missing = useMemo(() => family !== '' && !isFontInstalled(family), [family]);
  return (
    <div className="settings-stack-end">
      <TextControl
        value={family}
        labelId={labelId}
        mono={false}
        placeholder={placeholder}
        onCommit={(next) => void setSetting('appearance.fontFamily', next)}
      />
      {missing && (
        <span className="settings-note" data-tone="warn">
          {s.fontMissing}
        </span>
      )}
    </div>
  );
}

/** How text reads with the font and the size chosen above: it is simply drawn with them. */
export function TextSample() {
  const s = useStrings(strings);
  return (
    <div className="settings-block settings-sample" aria-hidden="true">
      <p className="settings-sample-prose">{s.sampleProse}</p>
      <p className="settings-sample-code font-code">{s.sampleCode}</p>
    </div>
  );
}
