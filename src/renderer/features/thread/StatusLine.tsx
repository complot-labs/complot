import { memo, useState } from 'react';
import type { QueuedMessage, ThreadState } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Input } from '../../ui/Input';
import { useSeconds } from './clock';
import { formatElapsed } from './format';
import { threadStrings } from './strings';

export interface StatusLineProps {
  readonly state: ThreadState;
  /** When the running turn began; the seconds count from here. */
  readonly since?: number | null;
  /** What the tool says it is doing right now, in its own words. */
  readonly activity?: string | null;
  /** Messages waiting for the turn to end. */
  readonly queued?: readonly QueuedMessage[];
  /** "Stop", the one action word on the right. Without it the word is not there. */
  readonly onStop?: () => void;
  readonly onEditQueued?: (id: string, text: string) => void;
  readonly onRemoveQueued?: (id: string) => void;
  /** Sends a queued message at once, ahead of the turn's end. */
  readonly onSendQueuedNow?: (id: string) => void;
}

interface QueuedRowProps {
  readonly message: QueuedMessage;
  readonly onEdit: ((id: string, text: string) => void) | undefined;
  readonly onRemove: ((id: string) => void) | undefined;
  readonly onSendNow: ((id: string) => void) | undefined;
}

function QueuedRow({ message, onEdit, onRemove, onSendNow }: QueuedRowProps) {
  const s = useStrings(threadStrings);
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null && onEdit !== undefined) {
    const save = (): void => {
      const text = draft.trim();
      if (text !== '' && text !== message.text) onEdit(message.id, text);
      setDraft(null);
    };
    return (
      <li className="th-queued" data-editing="">
        <Input
          size={28}
          value={draft}
          autoFocus
          aria-label={s.editQueued}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              save();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            }
          }}
        />
        <span className="th-queued-tools">
          <Button size={24} onClick={() => setDraft(null)}>
            {s.cancelEdit}
          </Button>
          <Button size={24} variant="outline" onClick={save}>
            {s.saveQueued}
          </Button>
        </span>
      </li>
    );
  }
  return (
    <li className="th-queued">
      <Icon name="corner-down-left" size={14} />
      <span>{message.text}</span>
      <span className="th-queued-tools">
        {onSendNow !== undefined && (
          <IconButton
            label={s.sendQueuedNow}
            icon="arrow-up"
            size={24}
            tooltipSide="top"
            onClick={() => onSendNow(message.id)}
          />
        )}
        {onEdit !== undefined && (
          <IconButton
            label={s.editQueued}
            icon="pencil"
            size={24}
            tooltipSide="top"
            onClick={() => setDraft(message.text)}
          />
        )}
        {onRemove !== undefined && (
          <IconButton
            label={s.removeQueued}
            icon="x"
            size={24}
            tooltipSide="top"
            onClick={() => onRemove(message.id)}
          />
        )}
      </span>
    </li>
  );
}

/**
 * One line above the composer: what the thread is doing, for how long, what is
 * queued behind it, and the single word that stops it. Gone when idle.
 */
export const StatusLine = memo(function StatusLine({
  state,
  since = null,
  activity = null,
  queued = [],
  onStop,
  onEditQueued,
  onRemoveQueued,
  onSendQueuedNow,
}: StatusLineProps) {
  const s = useStrings(threadStrings);
  const [open, setOpen] = useState(false);
  const busy = state === 'running' || state === 'waiting';
  const counting = state === 'running' && since !== null;
  const now = useSeconds(counting);
  if (!busy && queued.length === 0) return null;
  const listed = open && queued.length > 0;
  return (
    <div className="th-status">
      {listed && (
        <ul className="th-queue" aria-label={s.queuedMessages}>
          {queued.map((message) => (
            <QueuedRow
              key={message.id}
              message={message}
              onEdit={onEditQueued}
              onRemove={onRemoveQueued}
              onSendNow={onSendQueuedNow}
            />
          ))}
        </ul>
      )}
      <div className="th-status-line" role="status">
        {busy && (
          <span className="th-status-state" data-tone={state === 'waiting' ? 'warn' : undefined}>
            {state === 'waiting'
              ? s.statusWaiting
              : activity !== null && activity !== ''
                ? activity
                : s.working}
          </span>
        )}
        {counting && since !== null && (
          <>
            <i aria-hidden="true">·</i>
            <span className="th-status-time">{formatElapsed(now - since)}</span>
          </>
        )}
        {queued.length > 0 && (
          <>
            {busy && <i aria-hidden="true">·</i>}
            <button
              type="button"
              className="th-status-word"
              aria-expanded={listed}
              onClick={() => setOpen((value) => !value)}
            >
              {s.statusQueued(queued.length)}
              <Icon name="chevron-up" size={12} />
            </button>
          </>
        )}
        {busy && onStop !== undefined && (
          <button type="button" className="th-status-word" data-action="" onClick={onStop}>
            {s.stop}
          </button>
        )}
      </div>
    </div>
  );
});
