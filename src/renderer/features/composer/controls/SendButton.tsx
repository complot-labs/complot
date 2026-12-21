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
  /** A turn runs and may be stopped: with a message being written, Stop stands beside Send. */
  readonly stoppable?: boolean;
  /** A send is on its way. */
  readonly working: boolean;
  /** Something attached is still being read: nothing can be sent for a moment, and nothing is said. */
  readonly held?: boolean;
  readonly onSend: (whenBusy: 'auto' | 'queue' | 'steer') => void;
  readonly onStop: () => void;
}

/** A square: the turn stops. Drawn, so it sits optically in the circle. */
function StopGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="4" y="4" width="8" height="8" rx="2" fill="currentColor" />
    </svg>
  );
}

/**
 * The end of the row. Send; Stop while a turn runs and there is nothing to
 * send; and while a turn runs and there is text, Stop beside the choice
 * between waiting for it (queue) and joining it (steer), where the tool can be
 * steered: the turn is stopped from the same place whatever is in the box.
 */
export function SendButton({ stoppable = false, ...props }: SendButtonProps) {
  const s = useStrings(composerStrings);
  const beside = stoppable && props.kind !== 'stop' && props.kind !== 'none' && !props.working;
  return (
    <>
      {beside && (
        <Tooltip label={s.stop} side="top">
          <button
            type="button"
            className="composer-send"
            data-kind="stop"
            data-control="stop"
            data-beside=""
            aria-label={s.stop}
            onClick={props.onStop}
          >
            <StopGlyph />
          </button>
        </Tooltip>
      )}
      <EndButton {...props} />
    </>
  );
}

function EndButton({ kind, working, held = false, onSend, onStop }: SendButtonProps) {
  const s = useStrings(composerStrings);
  const sendKey = useSetting('composer.sendKey');
  const whenBusy = useSetting('sessions.whenBusy');
  const keys = sendKey === 'enter' ? 'Enter' : 'Shift+Enter';

  if (kind === 'split' && !working && !held) {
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
  // One button through asleep, Send, Stop and a send on its way: the element stays and its three
  // signs share one place, so one is seen to give way to the next: the arrow leaves upward as the
  // message does, the square stands where it was, and at the turn's end the arrow comes back.
  const stop = !working && kind === 'stop';
  const asleep = working || kind === 'none' || (held && !stop);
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
        <span
          className="composer-send-face"
          data-face="send"
          data-on={!stop}
          data-sending={working ? '' : undefined}
        >
          <Icon name="arrow-up" filled />
        </span>
        <span className="composer-send-face" data-face="stop" data-on={stop}>
          <StopGlyph />
        </span>
        {working && (
          <span className="composer-send-face" data-face="sending">
            <WorkingMark size={14} pattern="think" />
          </span>
        )}
      </button>
    </Tooltip>
  );
}
