import './compare.css';
import { useMemo } from 'react';
import type { ProviderStatus } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { getSetting } from '../../../lib/settings';
import { IconButton } from '../../../ui/IconButton';
import {
  AccessControl,
  type ControlScope,
  ModelControl,
  splitControls,
} from '../../composer';
import { loadControls, useControls } from '../controls';
import { NEW_DRAFT } from '../state';
import { type AddedRun, changeRun, removeRun, retoolRun } from './store';
import { compareStrings } from './strings';

/**
 * The values a run on `providerId` starts with: what the person last chose
 * for that tool, the model picked, and the effort last set with that model.
 * Only that tool's own values: nothing is taken from another tool.
 */
export async function startingValues(
  providerId: string,
  modelId: string,
): Promise<Record<string, string>> {
  const remembered = getSetting('code.lastControls')[providerId] ?? {};
  const first = await loadControls(providerId);
  const model = first.find((control) => control.role === 'model');
  const values: Record<string, string> = {
    ...remembered,
    ...(model === undefined ? {} : { [model.id]: modelId }),
  };
  const resolved = await host.call('sessions.controls', { providerId, values });
  const effort = resolved.find((control) => control.role === 'effort');
  const last = getSetting('composer.modelEfforts')[providerId]?.[modelId];
  if (
    effort !== undefined &&
    last !== undefined &&
    effort.options.some((option) => option.id === last && option.unavailable === null)
  ) {
    values[effort.id] = last;
  }
  return values;
}

export interface RunsRowProps {
  readonly runs: readonly AddedRun[];
  /** The tools a run may use: ready and not at their plan's limit. */
  readonly tools: readonly ProviderStatus[];
  readonly providers: readonly ProviderStatus[];
  readonly onError: (error: unknown) => void;
}

/** The tools added to the request, one line each, under the message box. */
export function RunsRow({ runs, tools, providers, onError }: RunsRowProps) {
  if (runs.length === 0) return null;
  return (
    <div className="code-runs">
      {runs.map((run) => (
        <RunLine key={run.key} run={run} tools={tools} providers={providers} onError={onError} />
      ))}
    </div>
  );
}

function RunLine({
  run,
  tools,
  providers,
  onError,
}: {
  readonly run: AddedRun;
  readonly tools: readonly ProviderStatus[];
  readonly providers: readonly ProviderStatus[];
  readonly onError: (error: unknown) => void;
}) {
  const s = useStrings(compareStrings);
  const provider = providers.find((entry) => entry.id === run.providerId);
  const controls = useControls(
    run.providerId,
    run.values,
    `${provider?.state ?? ''}:${provider?.version ?? ''}`,
  );
  // Its own place for the once-per-thread question an unrestricted value asks.
  const scope = useMemo<ControlScope | null>(
    () =>
      provider === undefined
        ? null
        : {
            provider,
            threadId: `${NEW_DRAFT}:${run.key}`,
            busy: false,
            started: false,
            onControlChange: (controlId: string, value: string) =>
              changeRun(run.key, controlId, value),
          },
    [provider, run.key],
  );
  if (provider === undefined || scope === null) return null;
  const sets = splitControls(controls);
  return (
    <div className="code-run-line composer-under" data-run={run.key}>
      <div className="composer-under-place">
        <span className="code-runs-label">{s.alsoOn}</span>
        <ModelControl
          sets={sets}
          level={0}
          scope={scope}
          providers={tools}
          canSwitchProvider
          onProviderChange={({ providerId, modelId }) => {
            startingValues(providerId, modelId).then(
              (values) => retoolRun(run.key, providerId, values),
              onError,
            );
          }}
          loadControls={loadControls}
          onOpenProviderSettings={undefined}
        />
        {sets.access.map((control, index) => (
          <AccessControl
            key={control.id}
            control={control}
            index={index}
            level={1}
            scope={scope}
          />
        ))}
      </div>
      <div className="composer-under-end">
        <IconButton
          size={24}
          icon="x"
          label={s.removeRun}
          tooltipSide="top"
          onClick={() => removeRun(run.key)}
        />
      </div>
    </div>
  );
}
