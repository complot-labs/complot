import { AlertDialog as Base } from '@base-ui/react/alert-dialog';
import { useRef } from 'react';
import { useStrings } from '../lib/i18n';
import { createStore, useStore } from '../lib/store';
import { Button } from './Button';
import { useModalFlag } from './modal-state';
import { useOverMain } from './over-main';
import { uiStrings } from './strings';

export interface ConfirmOptions {
  /** The question, with the thing named: "Delete the thread “Fix login”?" */
  readonly title: string;
  /** Exactly what will be lost, in one line. */
  readonly body?: string;
  /** The verb of the action: "Delete", "Discard". Never "OK". */
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  /** A destructive action: the confirm button fills with the failure color and Cancel takes the focus. */
  readonly danger?: boolean;
  /**
   * A step that removes a limit and loses nothing (a mode that stops asking):
   * the confirm button fills with the warning color and Cancel takes the
   * focus. `danger` wins when both are given.
   */
  readonly warn?: boolean;
}

export interface ConfirmDialogProps extends ConfirmOptions {
  readonly open: boolean;
  /** `true` when the action was confirmed. */
  readonly onResolve: (confirmed: boolean) => void;
}

/** Asks before something is lost or a limit is removed. It closes only through one of its two buttons or Escape. */
export function ConfirmDialog({
  open,
  onResolve,
  title,
  body,
  confirmLabel,
  cancelLabel,
  danger,
  warn,
}: ConfirmDialogProps) {
  const s = useStrings(uiStrings);
  const tone = danger ? 'danger' : warn ? 'warn' : null;
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useModalFlag(open);
  const place = useOverMain(open);
  return (
    <Base.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onResolve(false);
      }}
    >
      <Base.Portal>
        <Base.Backdrop className="ui-backdrop" />
        <Base.Viewport className="ui-dialog-viewport" style={place}>
          <Base.Popup
            className="ui-dialog ui-glass"
            data-weight="dialog"
            data-size="sm"
            initialFocus={tone === null ? confirm : cancel}
          >
            <div className="ui-dialog-head">
              <Base.Title className="ui-dialog-title">{title}</Base.Title>
              {body !== undefined && (
                <Base.Description className="ui-dialog-text">{body}</Base.Description>
              )}
            </div>
            <div className="ui-dialog-actions">
              <Button ref={cancel} size={36} onClick={() => onResolve(false)}>
                {cancelLabel ?? s.cancel}
              </Button>
              <Button
                ref={confirm}
                size={36}
                variant={tone ?? 'primary'}
                fill={tone !== null}
                onClick={() => onResolve(true)}
              >
                {confirmLabel}
              </Button>
            </div>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}

interface Pending extends ConfirmOptions {
  readonly open: boolean;
  readonly resolve: (confirmed: boolean) => void;
}

const pending = createStore<Pending | null>(null);

/**
 * Asks from anywhere and resolves with the answer:
 * `if (await confirm({ title, body, confirmLabel, danger: true })) …`
 * A question asked while another is open answers the first one with "no".
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  pending.get()?.resolve(false);
  return new Promise((resolve) => {
    pending.set({ ...options, open: true, resolve });
  });
}

/** Mounted once by `UiProvider`. */
export function ConfirmHost() {
  const current = useStore(pending);
  if (current === null) return null;
  const { open, resolve, ...options } = current;
  return (
    <ConfirmDialog
      {...options}
      open={open}
      onResolve={(confirmed) => {
        resolve(confirmed);
        // Keep the words while the panel fades out.
        pending.set((previous) => (previous === current ? { ...current, open: false } : previous));
      }}
    />
  );
}
