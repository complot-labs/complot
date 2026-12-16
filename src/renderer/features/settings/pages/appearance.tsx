import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccentPreference,
  BackdropKind,
  ThemePreference,
} from '../../../../shared/appearance';
import { ACCENTS, THEMES } from '../../../../shared/appearance';
import { schemaStrings } from '../../../../shared/settings-schema';
import { useStrings } from '../../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../../lib/settings';
import { onAccent } from '../../../styles/appearance-model';
import { isFontInstalled, previewAccent } from '../../../styles/theme';
import { Button, Icon } from '../../../ui';
import { choosePicture, forgetPicture, usePictureUrl } from '../../motif/backdrop/picture';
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

/** Theme: three windows in miniature. System shows both, cut down the middle. */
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

/** While a custom accent is dragged, how often the setting is written (the window takes every value). */
const ACCENT_STORE_MS = 300;

/**
 * The custom accent while it is dragged: each value the picker sends is shown in the window at
 * once (`previewAccent`), and the setting (the store, the host, everything that follows it) is
 * written at a calm pace and once more with the last value. When the last value is stored and
 * nothing newer waits, the window follows the setting again.
 */
function useLiveAccent() {
  const [color, setColor] = useState<string | undefined>(undefined);
  const pending = useRef<{ latest?: string; timer?: ReturnType<typeof setTimeout>; turn: number }>({
    turn: 0,
  });

  const store = useCallback((): void => {
    const now = pending.current;
    now.timer = undefined;
    const next = now.latest;
    if (next === undefined) return;
    const turn = ++now.turn;
    const writes = [setSetting('appearance.accentColor', next)];
    if (getSetting('appearance.accent') !== 'custom') {
      writes.push(setSetting('appearance.accent', 'custom'));
    }
    void Promise.allSettled(writes).then(() => {
      if (turn !== now.turn || now.timer !== undefined || now.latest !== next) return;
      now.latest = undefined;
      previewAccent(undefined);
      setColor(undefined);
    });
  }, []);

  // Leaving the page in the middle of a drag still stores the last value.
  useEffect(
    () => () => {
      const now = pending.current;
      if (now.timer === undefined) return;
      clearTimeout(now.timer);
      store();
    },
    [store],
  );

  const drag = (next: string): void => {
    const now = pending.current;
    now.latest = next;
    previewAccent(next);
    setColor(next);
    now.timer ??= setTimeout(store, ACCENT_STORE_MS);
  };
  return { color, drag };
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
  const live = useLiveAccent();
  const shown = live.color ?? custom;
  const onCustom = (event: ChangeEvent<HTMLInputElement>): void => live.drag(event.target.value);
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
        data-checked={value === 'custom' || live.color !== undefined ? '' : undefined}
        title={s.customColor}
      >
        <span className="settings-pick-frame">
          <span className="settings-swatch" data-accent="custom" style={{ color: shown }}>
            {/* Black or white, whichever reads on the color chosen. */}
            <Icon name="plus" size={12} style={{ color: onAccent(shown) }} />
          </span>
        </span>
        <input type="color" aria-label={s.customColor} value={shown} onChange={onCustom} />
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

/**
 * The background's style: the glow that comes with the app, or the person's own picture. The
 * picture's tile opens the file dialog while there is none; once there is one it shows it, and
 * two buttons under the choice change or remove it.
 */
export function BackdropKindControl({ labelId }: RowProps) {
  const s = useStrings(strings);
  const kind = useSetting('appearance.backdropKind');
  const stamp = useSetting('appearance.backdropPictureStamp');
  // The glow's tile is lit in the glow's own color: the ink's, or the accent's.
  const color = useSetting('appearance.backdropColor');
  const url = usePictureUrl(stamp);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const value: BackdropKind = kind === 'picture' && stamp !== '' ? 'picture' : 'glow';

  const choose = (event: ChangeEvent<HTMLInputElement>): void => {
    const picked = event.target.files?.[0];
    event.target.value = '';
    if (picked === undefined) return;
    setFailed(false);
    setBusy(true);
    choosePicture(picked)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  const onChange = (next: BackdropKind): void => {
    if (next === 'picture' && stamp === '') {
      file.current?.click();
      return;
    }
    void setSetting('appearance.backdropKind', next);
  };
  return (
    <div className="settings-stack">
      <Picker
        labelledBy={labelId}
        value={value}
        onChange={onChange}
        options={[
          {
            value: 'glow' as const,
            label: s.backdropGlow,
            preview: (
              <span className="settings-backdrop-thumb" data-kind="glow" data-color={color} />
            ),
          },
          {
            value: 'picture' as const,
            label: s.backdropPicture,
            preview:
              url === undefined ? (
                <span className="settings-backdrop-thumb" data-kind="add" aria-busy={busy}>
                  <Icon name="plus" />
                </span>
              ) : (
                <span
                  className="settings-backdrop-thumb"
                  data-kind="picture"
                  style={{ backgroundImage: `url("${url}")` }}
                />
              ),
          },
        ]}
      />
      {stamp !== '' && (
        <div className="settings-inline">
          <Button size={24} variant="outline" loading={busy} onClick={() => file.current?.click()}>
            {s.pictureAnother}
          </Button>
          <Button size={24} variant="quiet" onClick={() => void forgetPicture()}>
            {s.pictureRemove}
          </Button>
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        hidden
        onChange={choose}
      />
      {failed && (
        <span className="settings-note" data-tone="bad" role="alert">
          {s.pictureUnreadable}
        </span>
      )}
    </div>
  );
}
