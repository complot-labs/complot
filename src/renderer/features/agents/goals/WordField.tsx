/** A few words for a plan, written in place: Enter sends, Escape lets go. */
import { type ReactNode, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Textarea } from '../../../ui/Textarea';
import { goalStrings } from './strings';

export function WordField({
  label,
  placeholder,
  action,
  children,
  onSend,
  onCancel,
}: {
  readonly label: string;
  readonly placeholder: string;
  /** The verb of its button. */
  readonly action: string;
  /** What stands before the buttons (who does it). */
  readonly children?: ReactNode;
  readonly onSend: (text: string) => Promise<unknown>;
  readonly onCancel: () => void;
}) {
  const s = useStrings(goalStrings);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = (): void => {
    const said = text.trim();
    if (said === '' || busy) return;
    setBusy(true);
    void onSend(said).finally(() => setBusy(false));
  };
  return (
    <div className="gl-field">
      <Textarea
        autoFocus
        value={text}
        maxHeight="20vh"
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="gl-field-foot">
        {children}
        <span className="gl-field-acts">
          <Button size={28} onClick={onCancel}>
            {s.cancel}
          </Button>
          <Button
            size={28}
            variant="primary"
            loading={busy}
            disabled={text.trim() === ''}
            data-action="send-word"
            onClick={send}
          >
            {action}
          </Button>
        </span>
      </div>
    </div>
  );
}
