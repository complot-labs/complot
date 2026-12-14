/**
 * How much an agent may do without asking: one control, in its details and when
 * it is made. The app's own level in the app's words, one line each saying what
 * it means for asks. When the tool runs in its own mode that asks nothing, that
 * mode is the level: the choice is not offered, the line says whose mode set it,
 * in the tool's words, and one quiet control leads to that mode.
 */
import type { PolicyMode } from '../../../shared/browser';
import { liftedBy } from '../../../shared/levels';
import type { SessionControl } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { landOnControl } from './land';
import { type AgentsStrings, agentsStrings } from './strings';

// The top level's name says all it means: it has no second line.
const MODES = [
  ['ask', 'modeAsk', 'modeAskLine'],
  ['guided', 'modeGuided', 'modeGuidedLine'],
  ['free', 'modeFree', null],
] as const satisfies readonly (readonly [
  PolicyMode,
  keyof AgentsStrings,
  keyof AgentsStrings | null,
])[];

export interface LevelChoiceProps {
  /** Names the radio group: one per agent (or per form). */
  readonly name: string;
  /** The tool's own name: a level its mode sets says whose mode it is. */
  readonly tool: string;
  /** The tool's controls, read with the agent's values. */
  readonly controls: readonly SessionControl[];
  readonly values: Readonly<Record<string, string>>;
  /** The app's own level, as the person chose it. */
  readonly level: PolicyMode;
  readonly onPick: (level: PolicyMode) => void;
}

export function LevelChoice({ name, tool, controls, values, level, onPick }: LevelChoiceProps) {
  const s = useStrings(agentsStrings);
  const lifted = liftedBy(controls, values);
  if (lifted !== null) {
    // Where the tool's mode is changed: the first of its access controls, in the same place.
    const mode = controls.find((control) => control.role === 'access')?.id ?? null;
    return (
      <fieldset className="ag-modes" data-lifted="" aria-label={s.permission}>
        <div className="ag-mode" data-mode="free" data-checked="" data-tone="bad">
          <span className="ag-mode-text">
            <span className="ag-mode-name">{s.modeFree}</span>
            <span className="ag-mode-line">
              {s.levelLifted(tool, lifted[0]?.label ?? '', lifted[1]?.label ?? '')}
            </span>
          </span>
          {mode !== null && (
            <Button
              size={24}
              variant="quiet"
              className="ag-mode-change"
              data-action="change-mode"
              onClick={(event) =>
                landOnControl(event.currentTarget.closest('.ag-details, [data-form]'), mode)
              }
            >
              {s.levelChange}
            </Button>
          )}
        </div>
      </fieldset>
    );
  }
  return (
    <fieldset className="ag-modes" aria-label={s.permission}>
      {MODES.map(([mode, label, line]) => (
        <label
          key={mode}
          className="ag-mode"
          data-mode={mode}
          data-tone={mode === 'free' ? 'bad' : undefined}
          data-checked={level === mode ? '' : undefined}
        >
          <input type="radio" name={name} checked={level === mode} onChange={() => onPick(mode)} />
          <span className="ag-mode-dot" aria-hidden="true" />
          <span className="ag-mode-text">
            <span className="ag-mode-name">{s[label]}</span>
            {line !== null && <span className="ag-mode-line">{s[line]}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
