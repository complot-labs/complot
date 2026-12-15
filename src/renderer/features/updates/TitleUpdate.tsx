/**
 * The app's own update in the title bar, whatever the section, beside the
 * other things that are there only while they have something to say. Up to
 * date, or a build with no update feed: nothing. While a newer version
 * downloads: a quiet ring, its percent on hover; a press opens Settings ›
 * About at the updates row. Once it is downloaded and verified: Update, one
 * press restarts into it (main asks first only when something is working),
 * busy from the press until the app is gone. A failure says so in Settings
 * only: the bar is not where a check that will run again is argued about.
 */
import { useState } from 'react';
import type { UpdateState } from '../../../shared/updates';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button, IconButton, Spinner, Tooltip } from '../../ui';
import { openSettings } from '../settings/dialog-store';
import { useUpdateState } from './store';
import { updateStrings } from './strings';

const R = 5.25;
const LENGTH = 2 * Math.PI * R;

export function UpdatePresence() {
  const s = useStrings(updateStrings);
  const state = useUpdateState();
  // A press waits for main: busy while the state is still the one pressed on; whatever main
  // reports next is its answer.
  const [pressedOn, setPressedOn] = useState<UpdateState | null>(null);
  if (state.kind === 'downloading') {
    const label =
      state.percent === null
        ? s.downloading(state.version)
        : s.downloadingPercent(state.version, state.percent);
    return (
      <IconButton
        className="upd-title ui-glass"
        label={label}
        data-state="downloading"
        onClick={() => openSettings('about', 'updates')}
      >
        {state.percent === null ? (
          <Spinner size={14} />
        ) : (
          <svg
            className="ui-ring"
            viewBox="0 0 14 14"
            fill="none"
            strokeWidth="1.75"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r={R} />
            <circle
              cx="7"
              cy="7"
              r={R}
              strokeLinecap="round"
              strokeDasharray={`${(LENGTH * state.percent) / 100} ${LENGTH}`}
              opacity={state.percent === 0 ? 0 : 1}
            />
          </svg>
        )}
      </IconButton>
    );
  }
  if (state.kind !== 'ready' && state.kind !== 'restarting') return null;
  const restarting = state.kind === 'restarting' || pressedOn === state;
  return (
    <Tooltip label={restarting ? s.restarting : s.updateTip(state.version)} side="bottom">
      <Button
        className="upd-title ui-glass"
        size={28}
        variant="quiet"
        icon="arrow-down-to-line"
        data-state="ready"
        loading={restarting}
        onClick={() => {
          setPressedOn(state);
          host.call('updates.install').catch(() => setPressedOn(null));
        }}
      >
        {s.update}
      </Button>
    </Tooltip>
  );
}
