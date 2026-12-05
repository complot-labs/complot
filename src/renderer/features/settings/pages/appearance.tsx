import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccentPreference,
  BackdropPicture,
  BackdropVariant,
  ThemePreference,
} from '../../../../shared/appearance';
import { ACCENTS, BACKDROPS, THEMES } from '../../../../shared/appearance';
import { defineStrings } from '../../../../shared/i18n';
import { schemaStrings } from '../../../../shared/settings-schema';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { isFontInstalled } from '../../../styles/theme';
import { Icon } from '../../../ui';
import { BackdropThumb } from '../../motif/backdrop/BackdropThumb';
import { decodePicture, PICTURES } from '../../motif/backdrop/pictures';
import { chooseOwnPicture } from '../../motif/backdrop/settings';
import { motifStrings } from '../../motif/strings';
import { TextControl } from '../RowView';
import { Picker } from './Picker';

const strings = defineStrings({
  en: {
    sampleProse: 'Threads, diffs and terminals read like this.',
    sampleCode: 'const total = items.reduce((sum, item) => sum + item.price, 0);',
    fontMissing: 'That font is not installed on this computer.',
    customColor: 'Custom color',
    pictureReplace: 'Choose another image',
  },
  es: {
    sampleProse: 'Así se leen los hilos, los diffs y las terminales.',
    sampleCode: 'const total = items.reduce((sum, item) => sum + item.price, 0);',
    fontMissing: 'Esa fuente no está instalada en este equipo.',
    customColor: 'Color personalizado',
    pictureReplace: 'Elegir otra imagen',
  },
});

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
            <Icon name="plus" size={12} />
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

/** The background of an empty thread: each choice is a still picture of itself. */
export function BackdropControl({ labelId }: RowProps) {
  const m = useStrings(motifStrings);
  const value = useSetting('appearance.backdrop');
  const color = useSetting('appearance.backdropColor');
  const chosen = useSetting('appearance.backdropPicture');
  const own = useSetting('appearance.backdropOwnPicture');
  const picture = useMemo(
    () => (chosen === 'own' ? (decodePicture(own) ?? 'peaks') : chosen),
    [chosen, own],
  );
  const names: Record<BackdropVariant, string> = {
    field: m.backdropField,
    matrix: m.backdropMatrix,
    picture: m.backdropPicture,
    still: m.backdropStill,
    none: m.backdropNone,
  };
  return (
    <Picker
      labelledBy={labelId}
      value={value}
      onChange={(next) => void setSetting('appearance.backdrop', next)}
      options={BACKDROPS.map((variant) => ({
        value: variant,
        label: names[variant],
        preview:
          variant === 'none' ? (
            <span className="settings-thumb-none" />
          ) : (
            <BackdropThumb variant={variant} picture={picture} color={color} width={104} />
          ),
      }))}
    />
  );
}

/** Which picture the dots draw: three that come with the app, or one of the person's own. */
export function BackdropPictureControl({ labelId }: RowProps) {
  const m = useStrings(motifStrings);
  const s = useStrings(strings);
  const value = useSetting('appearance.backdropPicture');
  const color = useSetting('appearance.backdropColor');
  const own = useSetting('appearance.backdropOwnPicture');
  const ownMap = useMemo(() => decodePicture(own), [own]);
  const file = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed) return;
    const timer = setTimeout(() => setFailed(false), 6000);
    return () => clearTimeout(timer);
  }, [failed]);

  const names: Record<BackdropPicture, string> = {
    peaks: m.picturePeaks,
    tide: m.pictureTide,
    orbit: m.pictureOrbit,
    own: m.pictureOwn,
  };
  const choose = (event: ChangeEvent<HTMLInputElement>): void => {
    const picked = event.target.files?.[0];
    event.target.value = '';
    if (picked === undefined) return;
    setFailed(false);
    chooseOwnPicture(picked).catch(() => setFailed(true));
  };
  const options = [
    ...PICTURES.map((id) => ({
      value: id as BackdropPicture,
      label: names[id],
      preview: <BackdropThumb variant="picture" picture={id} color={color} width={104} />,
    })),
    ...(ownMap === undefined
      ? []
      : [
          {
            value: 'own' as BackdropPicture,
            label: names.own,
            preview: <BackdropThumb variant="picture" picture={ownMap} color={color} width={104} />,
          },
        ]),
  ];
  return (
    <div className="settings-stack">
      <Picker
        labelledBy={labelId}
        value={value}
        onChange={(next) => void setSetting('appearance.backdropPicture', next)}
        options={options}
      >
        <button type="button" className="settings-pick" onClick={() => file.current?.click()}>
          <span className="settings-pick-frame settings-pick-add">
            <Icon name="plus" />
          </span>
          <span className="settings-pick-name">
            {ownMap === undefined ? m.pictureChoose : s.pictureReplace}
          </span>
        </button>
      </Picker>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={choose}
      />
      {failed && (
        <span className="settings-note" data-tone="bad" role="alert">
          {m.pictureUnreadable}
        </span>
      )}
    </div>
  );
}
