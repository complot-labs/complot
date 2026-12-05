import { useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { NEUTRAL_SWATCH } from '../../../styles/accents';
import { FACE_COLORS, type FaceColorId } from '../colors';
import { motifStrings } from '../strings';
import { Face } from './Face';
import '../motif.css';

/** What the picker chooses: a seed, and a color unless the face follows the ink. */
export interface FaceChoice {
  readonly seed: string;
  readonly color?: string;
}

export interface FacePickerProps {
  readonly value: FaceChoice;
  readonly onChange: (value: FaceChoice) => void;
  readonly className?: string;
}

const OPTIONS = 6;
const COLOR_NAMES = {
  mono: 'colorInk',
  blue: 'colorBlue',
  violet: 'colorViolet',
  green: 'colorGreen',
  amber: 'colorAmber',
  coral: 'colorCoral',
  rose: 'colorRose',
  teal: 'colorTeal',
} as const satisfies Record<FaceColorId, keyof (typeof motifStrings)['en']>;

function randomSeed(): string {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return Array.from(words, (word) => word.toString(36)).join('');
}

function choice(seed: string, color: string | undefined): FaceChoice {
  return color === undefined ? { seed } : { seed, color };
}

/**
 * Chooses an agent's face: a row of generated faces to pick from, Shuffle for
 * six new ones, and a color (the presets or any other). The large face is the
 * live preview.
 */
export function FacePicker({ value, onChange, className }: FacePickerProps) {
  const text = useStrings(motifStrings);
  const [options, setOptions] = useState<readonly string[]>(() => [
    value.seed,
    ...Array.from({ length: OPTIONS - 1 }, randomSeed),
  ]);
  const preset = FACE_COLORS.some((color) => color.value === value.color);
  const tint = value.color === undefined ? {} : { color: value.color };

  const shuffle = (): void => {
    const next = Array.from({ length: OPTIONS }, randomSeed);
    setOptions(next);
    onChange(choice(next[0] as string, value.color));
  };

  return (
    <div className={className === undefined ? 'motif-picker' : `motif-picker ${className}`}>
      <Face seed={value.seed} size={96} {...tint} />
      <div className="motif-picker-side">
        <div className="motif-picker-row">
          <fieldset className="motif-picker-row" aria-label={text.faces}>
            {options.map((seed, index) => (
              <button
                key={seed}
                type="button"
                className="motif-picker-face"
                aria-label={text.faceOption(index + 1)}
                aria-pressed={seed === value.seed}
                onClick={() => onChange(choice(seed, value.color))}
              >
                <Face seed={seed} size={32} {...tint} />
              </button>
            ))}
          </fieldset>
          <button type="button" className="motif-picker-shuffle" onClick={shuffle}>
            {text.shuffle}
          </button>
        </div>
        <fieldset className="motif-picker-row" aria-label={text.colors}>
          {FACE_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className="motif-picker-color"
              data-color={color.id}
              title={text[COLOR_NAMES[color.id]]}
              aria-label={text[COLOR_NAMES[color.id]]}
              aria-pressed={color.value === value.color}
              style={color.value === undefined ? undefined : { color: color.value }}
              onClick={() => onChange(choice(value.seed, color.value))}
            />
          ))}
          <label
            className="motif-picker-color motif-picker-custom"
            title={text.colorCustom}
            data-chosen={!preset}
            style={preset ? undefined : { color: value.color }}
          >
            <input
              type="color"
              aria-label={text.colorCustom}
              value={preset ? NEUTRAL_SWATCH : (value.color ?? NEUTRAL_SWATCH)}
              onChange={(event) => onChange(choice(value.seed, event.target.value))}
            />
          </label>
        </fieldset>
      </div>
    </div>
  );
}
