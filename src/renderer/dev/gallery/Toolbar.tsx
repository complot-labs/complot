import {
  ACCENTS,
  type AccentPreference,
  CONTRAST_RANGE,
  FONTS,
  type FontPreference,
  MOTION_PREFERENCES,
  type MotionPreference,
  TEXT_SIZE_RANGE,
  THEMES,
  type ThemePreference,
} from '../../../shared/appearance';
import { setSetting, useSetting } from '../../lib/settings';
import { IconButton } from '../../ui/IconButton';
import { Input } from '../../ui/Input';
import { Menu, MenuCheckItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../../ui/Menu';
import { Segmented } from '../../ui/Segmented';
import { Select } from '../../ui/Select';
import { Slider } from '../../ui/Slider';
import { Stepper } from '../../ui/Stepper';

export const STAGE = { min: 320, max: 1280, step: 8 } as const;

const title = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

const FONT_NAMES: Readonly<Record<FontPreference, string>> = {
  default: 'Geist',
  inter: 'Inter',
  system: 'System',
  custom: 'Installed…',
};

const MOTION_NAMES: Readonly<Record<MotionPreference, string>> = {
  system: 'System',
  on: 'Reduced',
  off: 'Full',
};

function Swatch({ accent }: { readonly accent: AccentPreference }) {
  const paint =
    accent === 'mono'
      ? 'var(--seed-ink)'
      : accent === 'custom'
        ? 'var(--seed-accent)'
        : `var(--accent-${accent})`;
  return <span className="size-12 flex-none rounded-full" style={{ background: paint }} />;
}

function Field({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex flex-none items-center gap-4">
      <span className="text-meta text-ink-3">{label}</span>
      {children}
    </div>
  );
}

/** Every appearance setting the kit answers to, applied live, plus the width of the stage. */
export function Toolbar({
  stage,
  onStageChange,
}: {
  readonly stage: number;
  readonly onStageChange: (width: number) => void;
}) {
  const theme = useSetting('appearance.theme');
  const accent = useSetting('appearance.accent');
  const accentColor = useSetting('appearance.accentColor');
  const contrast = useSetting('appearance.contrast');
  const font = useSetting('appearance.font');
  const fontFamily = useSetting('appearance.fontFamily');
  const textSize = useSetting('appearance.textSize');
  const motion = useSetting('appearance.reducedMotion');
  const menus = useSetting('appearance.translucentMenus');
  const material = useSetting('appearance.material');
  const diff = useSetting('appearance.diffPalette');

  return (
    <div className="flex flex-wrap items-center gap-x-16 gap-y-4">
      <Segmented
        label="Theme"
        value={theme}
        onValueChange={(next: ThemePreference) => void setSetting('appearance.theme', next)}
        options={THEMES.map((value) => ({ value, label: title(value) }))}
      />
      <Field label="Accent">
        <Select
          look="chevron"
          label="Accent"
          value={accent}
          onValueChange={(next) => void setSetting('appearance.accent', next)}
          options={ACCENTS.map((value) => ({
            value,
            label: title(value),
            leading: <Swatch accent={value} />,
          }))}
        />
        {accent === 'custom' && (
          <Input
            size={28}
            aria-label="Custom accent color"
            fieldClassName="w-[88px] flex-none font-code"
            defaultValue={accentColor}
            key={accentColor}
            maxLength={7}
            onChange={(event) => {
              const value = event.target.value.trim();
              if (/^#[0-9a-f]{6}$/i.test(value)) void setSetting('appearance.accentColor', value);
            }}
          />
        )}
      </Field>
      <Field label="Contrast">
        <Stepper
          label="Contrast"
          value={contrast}
          onValueChange={(next) => void setSetting('appearance.contrast', next)}
          min={CONTRAST_RANGE.min}
          max={CONTRAST_RANGE.max}
        />
      </Field>
      <Field label="Font">
        <Select
          look="chevron"
          label="Font"
          value={font}
          onValueChange={(next) => void setSetting('appearance.font', next)}
          options={FONTS.map((value) => ({ value, label: FONT_NAMES[value] }))}
        />
        {font === 'custom' && (
          <Input
            size={28}
            aria-label="Installed font family"
            placeholder="Family name"
            fieldClassName="w-[140px] flex-none"
            defaultValue={fontFamily}
            onBlur={(event) => void setSetting('appearance.fontFamily', event.target.value.trim())}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        )}
      </Field>
      <Field label="Text">
        <Stepper
          label="Text size, percent"
          value={textSize}
          onValueChange={(next) => void setSetting('appearance.textSize', next)}
          min={TEXT_SIZE_RANGE.min}
          max={TEXT_SIZE_RANGE.max}
          step={5}
        />
      </Field>
      <Field label="Motion">
        <Select
          look="chevron"
          label="Reduced motion"
          value={motion}
          onValueChange={(next) => void setSetting('appearance.reducedMotion', next)}
          options={MOTION_PREFERENCES.map((value) => ({ value, label: MOTION_NAMES[value] }))}
        />
      </Field>
      <Menu align="end" trigger={<IconButton label="More appearance settings" icon="sliders" />}>
        <MenuCheckItem
          icon="blend"
          checked={menus}
          onCheckedChange={(next) => void setSetting('appearance.translucentMenus', next)}
        >
          Translucent menus
        </MenuCheckItem>
        <MenuCheckItem
          icon="diff"
          checked={diff === 'colorblind'}
          onCheckedChange={(next) =>
            void setSetting('appearance.diffPalette', next ? 'colorblind' : 'standard')
          }
        >
          Colorblind diff
        </MenuCheckItem>
        <MenuSeparator />
        <MenuRadioGroup
          value={material === 'none' ? 'none' : 'mica'}
          onValueChange={(next: 'none' | 'mica') => void setSetting('appearance.material', next)}
        >
          <MenuRadioItem icon="app-window" value="none">
            Solid window
          </MenuRadioItem>
          <MenuRadioItem icon="layers" value="mica">
            Translucent window
          </MenuRadioItem>
        </MenuRadioGroup>
      </Menu>
      <span className="flex-1" />
      <Field label="Stage">
        <div className="w-[168px]">
          <Slider
            label="Stage width"
            value={stage}
            onValueChange={onStageChange}
            min={STAGE.min}
            max={STAGE.max}
            step={STAGE.step}
            format={(value) => (value >= STAGE.max ? 'Full' : `${value}`)}
          />
        </div>
      </Field>
    </div>
  );
}
