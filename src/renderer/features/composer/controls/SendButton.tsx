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

  if (kind === 'split' && !working) {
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
            <Icon name="arrow-up" filled />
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
  // One button through asleep, Send, Stop and a send on its way: the element stays, so what
  // changes between them (its fill, its warmth, the arrow waking) is seen to change.
  const stop = !working && kind === 'stop';
  const asleep = working || kind === 'none';
  const label = working ? s.sending : stop ? s.stop : kind === 'queue' ? s.queue : s.send;
  return (
    <Tooltip label={label} side="top" disabled={asleep} {...(stop ? {} : { keys })}>
      <button
        type="button"
        className="composer-send"
        data-kind={working ? undefined : stop ? 'stop' : kind === 'none' ? 'send' : kind}
        data-control={asleep ? undefined : stop ? 'stop' : 'send'}
        disabled={asleep}
        aria-label={label}
        onClick={stop ? onStop : () => onSend('auto')}
      >
        {working ? (
          <WorkingMark size={14} />
        ) : stop ? (
          <StopGlyph />
        ) : (
          <Icon name="arrow-up" filled />
        )}
      </button>
    </Tooltip>
  );
}
