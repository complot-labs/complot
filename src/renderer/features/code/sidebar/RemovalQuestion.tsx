import { AlertDialog as Base } from '@base-ui/react/alert-dialog';
import { useRef } from 'react';
import { useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { useModalFlag } from '../../../ui/modal-state';
import { useOverMain } from '../../../ui/over-main';
import { uiStrings } from '../../../ui/strings';
import { agreeToRemoval, close, holds, pending } from './removal-ask';

export { askRemoval, type Lost, type RemovalAsk } from './removal-ask';

/** The words keep the room they first took: whatever the disk says, the box does not move. */
function keepRoom(element: HTMLSpanElement | null): void {
  if (element !== null) element.style.minHeight = `${element.offsetHeight}px`;
}

/**
 * Mounted once, by the sidebar. The kit's question (`ConfirmDialog`) with two things it does
 * not have: a line that fills in after the box is up, and a yes that may come before it.
 * Like every such question it closes only through one of its two buttons or Escape.
 */
export function RemovalQuestion() {
  const s = useStrings(uiStrings);
  const current = useStore(pending);
  const cancel = useRef<HTMLButtonElement>(null);
  useModalFlag(current?.open === true);
  const place = useOverMain(current?.open === true);
  if (current === null) return null;
  const answer = (confirmed: boolean): void => close(current.resolve, confirmed);
  const worktrees = current.read?.worktrees ?? current.worktrees;
  return (
    <Base.Root
      open={current.open}
      onOpenChange={(next) => {
        if (!next) answer(false);
      }}
    >
      <Base.Portal>
        <Base.Backdrop className="ui-backdrop" />
        <Base.Viewport className="ui-dialog-viewport" style={place}>
          <Base.Popup
            className="ui-dialog ui-glass"
            data-weight="dialog"
            data-size="sm"
            initialFocus={cancel}
          >
            <div className="ui-dialog-head">
              <Base.Title className="ui-dialog-title">{current.title}</Base.Title>
              <Base.Description className="ui-dialog-text">
                <span key={current.id} ref={keepRoom} className="code-removal-words">
                  {current.body(worktrees)}
                  {current.check !== null && worktrees > 0 && (
                    <span
                      className="code-removal-lost"
                      data-lost={
                        current.early || (current.read !== null && holds(current.read))
                          ? ''
                          : undefined
                      }
                    >
                      {current.read === null ? current.checking : current.lost(current.read)}
                    </span>
                  )}
                </span>
              </Base.Description>
            </div>
            <div className="ui-dialog-actions">
              <Button ref={cancel} size={36} onClick={() => answer(false)}>
                {s.cancel}
              </Button>
              <Button
                size={36}
                variant="danger"
                fill
                aria-busy={current.early || undefined}
                onClick={agreeToRemoval}
              >
                {current.confirmLabel}
              </Button>
            </div>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}
