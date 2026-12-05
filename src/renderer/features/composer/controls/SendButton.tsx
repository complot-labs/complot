import { useStrings } from '../../../lib/i18n';
import { useSetting } from '../../../lib/settings';
import { Icon } from '../../../ui/Icon';
import { Menu, MenuItem } from '../../../ui/Menu';
import { Tooltip } from '../../../ui/Tooltip';
import { WorkingMark } from '../motif';
import { composerStrings } from '../strings';
import type { SendKind } from './model';

export interface SendButtonProps {
  readonly kind: SendKind;
  /** A send is on its way, or a picture is still being stored. */
  readonly working: boolean;
  readonly onSend: (whenBusy: 'auto' | 'queue' | 'steer') => void;
  readonly onStop: () => void;
}

/** A square: the turn stops. Drawn, so it sits optically in the circle. */
function StopGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="4.75" y="4.75" width="6.5" height="6.5" rx="1.25" fill="currentColor" />
    </svg>
  );
}

/**
 * The end of the row. Send; Stop while a turn runs and there is nothing to
 * send; and while a turn runs and there is text, the choice between waiting
 * for it (queue) and joining it (steer), where the tool can be steered.
 */
export function SendButton({ kind, working, onSend, onStop }: SendButtonProps) {
  const s = useStrings(composerStrings);
  const sendKey = useSetting('composer.sendKey');
  const whenBusy = useSetting('sessions.whenBusy');
  const keys = sendKey === 'enter' ? 'Enter' : 'Shift+Enter';

  if (working) {
    return (
      <button type="button" className="composer-send" disabled aria-label={s.sending}>
        <WorkingMark size={14} />
      </button>
    );
  }
  if (kind === 'stop') {
    return (
      <Tooltip label={s.stop} side="top">
        <button
          type="button"
          className="composer-send"
          data-kind="stop"
          data-control="stop"
          aria-label={s.stop}
          onClick={onStop}
        >
          <StopGlyph />
        </button>
      </Tooltip>
    );
  }
  if (kind === 'none') {
    return (
      <button type="button" className="composer-send" data-kind="send" disabled aria-label={s.send}>
        <Icon name="arrow-up" />
      </button>
    );
  }
  if (kind === 'split') {
    const usual = whenBusy === 'steer' ? s.steer : s.queue;
    return (
      <span className="composer-send-split">
        <Tooltip label={usual} keys={keys} side="top">
          <button
            type="button"
            className="composer-send"
            data-kind="split"
            data-control="send"
            aria-label={usual}
            onClick={() => onSend('auto')}
          >
            <Icon name="arrow-up" />
          </button>
        </Tooltip>
        <Menu
          side="top"
          align="end"
          trigger={
            <button
              type="button"
              className="composer-send"
              data-kind="choose"
              data-control="send-options"
              aria-label={s.sendOptions}
            >
              <Icon name="chevron-down" size={12} />
            </button>
          }
        >
          <MenuItem icon="clock" onSelect={() => onSend('queue')} current={whenBusy === 'queue'}>
            {s.queue}
          </MenuItem>
          <MenuItem icon="forward" onSelect={() => onSend('steer')} current={whenBusy === 'steer'}>
            {s.steer}
          </MenuItem>
        </Menu>
      </span>
    );
  }
  const label = kind === 'queue' ? s.queue : s.send;
  return (
    <Tooltip label={label} keys={keys} side="top">
      <button
        type="button"
        className="composer-send"
        data-kind={kind}
        data-control="send"
        aria-label={label}
        onClick={() => onSend('auto')}
      >
        <Icon name="arrow-up" />
      </button>
    </Tooltip>
  );
}
