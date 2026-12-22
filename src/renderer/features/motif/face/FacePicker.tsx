import { useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Tooltip } from '../../../ui/Tooltip';
import { motifStrings } from '../strings';
import { BODY_IDS, type BodyId } from './bodies';
import { Face } from './Face';
import { formatSeed, newVariation, parseSeed } from './recipe';

/** A color the picker offers: what is stored, how it is drawn, what it is called. */
export interface PickerColor<C extends string> {
  readonly id: C;
  /** Any CSS color. */
  readonly value: string;
  readonly label: string;
}

/** What the picker chooses: the character's recipe (`<body>:<variation>`) and its color. */
export interface FaceChoice<C extends string = string> {
  readonly seed: string;
  readonly color: C;
}

export interface FacePickerProps<C extends string> {
  readonly value: FaceChoice<C>;
  readonly colors: readonly PickerColor<C>[];
  readonly onChange: (value: FaceChoice<C>) => void;
  /** The large live character on the left; without it only the choices are drawn. */
  readonly preview?: boolean;
  readonly className?: string;
}

const BODY_NAMES = {
  stone: 'bodyStone',
  tile: 'bodyTile',
  drop: 'bodyDrop',
  comb: 'bodyComb',
  cloud: 'bodyCloud',
  pill: 'bodyPill',
  fin: 'bodyFin',
  bean: 'bodyBean',
  kite: 'bodyKite',
  clover: 'bodyClover',
  star: 'bodyStar',
  arch: 'bodyArch',
} as const satisfies Record<BodyId, keyof (typeof motifStrings)['en']>;

function pick<T>(items: readonly T[]): T {
  const [word = 0] = crypto.getRandomValues(new Uint32Array(1));
  return items[word % items.length] as T;
}

/** A fresh recipe: any body, a new variation. */
export function randomSeed(): string {
  return formatSeed(pick(BODY_IDS), newVariation());
}

/**
 * Chooses an agent's character: one of the twelve bodies, a color, or Shuffle
 * for a whole new one. The large character is the live preview: it shows the
 * choice under the pointer before it is taken, and looks back when hovered.
 */
export function FacePicker<C extends string>({
  value,
  colors,
  onChange,
  preview = true,
  className,
}: FacePickerProps<C>) {
  const text = useStrings(motifStrings);
  // What the pointer is on: shown in the preview until it leaves.
  const [peek, setPeek] = useState<Partial<FaceChoice<C>> | null>(null);
  const chosen = parseSeed(value.seed);
  const cssOf = (id: C): string | undefined => colors.find((color) => color.id === id)?.value;
  const color = cssOf(value.color);
  const shown = { ...value, ...peek };

  const shuffle = (): void => {
    setPeek(null);
    onChange({ seed: randomSeed(), color: pick(colors).id });
  };

  return (
    <div className={className === undefined ? 'chr-picker' : `chr-picker ${className}`}>
      {preview && (
        <span className="chr-picker-preview" data-preview="">
          <Face seed={shown.seed} color={cssOf(shown.color)} size={96} />
        </span>
      )}
      <div className="chr-picker-side">
        <fieldset
          className="chr-picker-bodies"
          aria-label={text.bodies}
          onPointerLeave={() => setPeek(null)}
        >
          {BODY_IDS.map((id, index) => {
            const seed = formatSeed(id, chosen.variation);
            return (
              // The first half opens upward and the second downward: a name never covers a body.
              <Tooltip
                key={id}
                label={text[BODY_NAMES[id]]}
                side={index < BODY_IDS.length / 2 ? 'top' : 'bottom'}
              >
                <button
                  type="button"
                  className="chr-picker-body"
                  data-body={id}
                  aria-label={text[BODY_NAMES[id]]}
                  aria-pressed={id === chosen.body}
                  onPointerEnter={() => setPeek({ seed })}
                  onFocus={() => setPeek({ seed })}
                  onBlur={() => setPeek(null)}
                  onClick={() => onChange({ seed, color: value.color })}
                >
                  <Face seed={seed} color={color} size={28} still />
                </button>
              </Tooltip>
            );
          })}
        </fieldset>
        <div className="chr-picker-row">
          <fieldset
            className="chr-picker-colors"
            aria-label={text.colors}
            onPointerLeave={() => setPeek(null)}
          >
            {colors.map((entry) => (
              <Tooltip key={entry.id} label={entry.label} side="bottom">
                <button
                  type="button"
                  className="chr-picker-color"
                  data-color={entry.id}
                  style={{ color: entry.value }}
                  aria-label={entry.label}
                  aria-pressed={entry.id === value.color}
                  onPointerEnter={() => setPeek({ color: entry.id })}
                  onFocus={() => setPeek({ color: entry.id })}
                  onBlur={() => setPeek(null)}
                  onClick={() => onChange({ seed: value.seed, color: entry.id })}
                />
              </Tooltip>
            ))}
          </fieldset>
          <Button size={28} icon="refresh" data-action="shuffle" onClick={shuffle}>
            {text.shuffle}
          </Button>
        </div>
      </div>
    </div>
  );
}
