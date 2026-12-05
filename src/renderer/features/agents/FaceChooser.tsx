import { useState } from 'react';
import { AGENT_COLORS, type AgentColor } from '../../../shared/agents';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Tooltip } from '../../ui/Tooltip';
import { Face } from '../motif/face/Face';
import { agentColor } from './colors';
import { type AgentsStrings, agentsStrings } from './strings';

export interface FaceChoice {
  readonly seed: string;
  readonly color: AgentColor;
}

export interface FaceChooserProps {
  readonly value: FaceChoice;
  readonly onChange: (value: FaceChoice) => void;
  /** The large face on the left; without it only the choices are drawn. */
  readonly preview?: boolean;
}

const OPTIONS = 6;

const COLOR_NAMES = {
  slate: 'colorSlate',
  red: 'colorRed',
  orange: 'colorOrange',
  amber: 'colorAmber',
  green: 'colorGreen',
  teal: 'colorTeal',
  blue: 'colorBlue',
  indigo: 'colorIndigo',
  violet: 'colorViolet',
  pink: 'colorPink',
} as const satisfies Record<AgentColor, keyof AgentsStrings>;

export function randomSeed(): string {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return Array.from(words, (word) => word.toString(36)).join('');
}

/**
 * Chooses an agent's face: six generated faces to pick from, Shuffle for six
 * new ones, and one of the agent colors. The large face is the live preview:
 * it blinks and leans toward the pointer like the real one.
 */
export function FaceChooser({ value, onChange, preview = true }: FaceChooserProps) {
  const s = useStrings(agentsStrings);
  const [options, setOptions] = useState<readonly string[]>(() => [
    value.seed,
    ...Array.from({ length: OPTIONS - 1 }, randomSeed),
  ]);
  const color = agentColor(value.color);

  const shuffle = (): void => {
    const next = Array.from({ length: OPTIONS }, randomSeed);
    setOptions(next);
    onChange({ seed: next[0] as string, color: value.color });
  };

  return (
    <div className="ag-chooser">
      {preview && (
        <span className="ag-chooser-preview">
          <Face seed={value.seed} color={color} size={96} />
        </span>
      )}
      <div className="ag-chooser-side">
        <div className="ag-chooser-row">
          <fieldset className="ag-chooser-faces" aria-label={s.fieldFace}>
            {options.map((seed, index) => (
              <button
                key={seed}
                type="button"
                className="ag-chooser-face"
                aria-label={s.faceOption(index + 1)}
                aria-pressed={seed === value.seed}
                onClick={() => onChange({ seed, color: value.color })}
              >
                <Face seed={seed} color={color} size={32} />
              </button>
            ))}
          </fieldset>
          <Button size={28} icon="refresh" onClick={shuffle}>
            {s.shuffle}
          </Button>
        </div>
        <fieldset className="ag-chooser-colors" aria-label={s.fieldColor}>
          {AGENT_COLORS.map((name) => (
            <Tooltip key={name} label={s[COLOR_NAMES[name]]} side="bottom">
              <button
                type="button"
                className="ag-swatch"
                style={{ color: agentColor(name) }}
                aria-label={s[COLOR_NAMES[name]]}
                aria-pressed={name === value.color}
                onClick={() => onChange({ seed: value.seed, color: name })}
              />
            </Tooltip>
          ))}
        </fieldset>
      </div>
    </div>
  );
}
