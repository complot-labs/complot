import type { RefObject } from 'react';
import type { ProviderId, ProviderStatus, SessionControl } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import {
  AccessControl,
  type ControlScope,
  ModelControl,
  type ProviderPick,
  type RowLevel,
  splitControls,
} from '../composer';
import { chosenOption, loadControls } from './controls';
import { forAgents } from './model';
import { agentsStrings } from './strings';

export interface ToolControlsProps {
  /** Names what the controls belong to: an unrestricted value asks once per key. */
  readonly scopeKey: string;
  readonly providers: readonly ProviderStatus[];
  readonly provider: ProviderStatus;
  readonly controls: readonly SessionControl[];
  /** A turn runs: a change that waits for the next turn says so. */
  readonly busy?: boolean;
  readonly started?: boolean;
  /** How much the controls say: 0 everything, 3 only their glyphs. */
  readonly level?: RowLevel;
  readonly onControlChange: (controlId: string, value: string) => void;
  /** A model of another tool was picked in the rail (an agent being made). */
  readonly onProviderChange?: (pick: ProviderPick) => void;
  /**
   * An agent that exists: the rail holds its tool first, then the other ready
   * tools; a model of another tool moves the agent there (its next turn opens
   * with a brief).
   */
  readonly onHandOff?: (pick: ProviderPick) => void;
  /** Which parts to draw. Default: the model. */
  readonly show?: 'model' | 'access';
  /** With `access`: only the control of this id (a row of its own in the details). */
  readonly only?: string;
  /** The field the controls sit in: the model picker lines up with its start edge. */
  readonly field?: RefObject<Element | null>;
  /** The model chip's type: `ui` where it stands beside the access chips (one size in a row). */
  readonly text?: 'ui' | 'meta';
}

const fromDefaults = (providerId: ProviderId): Promise<readonly SessionControl[]> =>
  loadControls(providerId);

/**
 * The shared pickers over an agent's values: the model control (tool mark,
 * the model's exact name, the effort) and the tool's access controls, every
 * word exactly as the tool reports it.
 */
export function ToolControls({
  scopeKey,
  providers,
  provider,
  controls,
  busy = false,
  started = false,
  level = 0,
  onControlChange,
  onProviderChange,
  onHandOff,
  show = 'model',
  only,
  field,
  text,
}: ToolControlsProps) {
  const sets = splitControls(controls);
  const scope: ControlScope = { provider, threadId: scopeKey, busy, started, onControlChange };
  if (show === 'access') {
    return (
      <>
        {sets.access.map((control, index) =>
          only !== undefined && control.id !== only ? null : (
            <AccessControl
              key={control.id}
              control={control}
              index={index}
              level={level}
              scope={scope}
            />
          ),
        )}
      </>
    );
  }
  return (
    <ModelControl
      sets={sets}
      level={level}
      scope={scope}
      providers={forAgents(providers)}
      canSwitchProvider={onProviderChange !== undefined}
      onProviderChange={onProviderChange}
      onHandOff={onHandOff}
      loadControls={fromDefaults}
      onOpenProviderSettings={undefined}
      {...(text === undefined ? {} : { text })}
      {...(field === undefined ? {} : { anchor: field, align: 'start' as const })}
    />
  );
}

/** One plain sentence per value that widens access or removes the limits; nothing for careful values. */
export function RiskNotes({ controls }: { readonly controls: readonly SessionControl[] }) {
  const s = useStrings(agentsStrings);
  const risky = controls.flatMap((control) => {
    const option = chosenOption(control);
    return option === null || option.risk === 'none' ? [] : [{ control, option }];
  });
  if (risky.length === 0) return null;
  return (
    <>
      {risky.map(({ control, option }) => (
        <p
          key={control.id}
          className="ag-risk"
          data-tone={option.risk === 'unrestricted' ? 'strong' : 'warn'}
          role="note"
        >
          {option.risk === 'unrestricted' ? s.unrestricted(option.label) : s.elevated(option.label)}
        </p>
      ))}
    </>
  );
}
