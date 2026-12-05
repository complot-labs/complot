import { Dialog as Base } from '@base-ui/react/dialog';
import type { ReactNode } from 'react';
import { cx } from './cx';
import { useModalFlag } from './modal-state';

export interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  /** One line under the title. */
  readonly description?: ReactNode;
  /** `sm` for a question, `md` for a small form, `lg` for a workspace such as settings. */
  readonly size?: 'sm' | 'md' | 'lg';
  readonly children?: ReactNode;
  /** Bottom right: a quiet Cancel, then the primary. */
  readonly actions?: ReactNode;
  /** `false` keeps it open on Escape and outside presses, for work that must not be lost. */
  readonly dismissible?: boolean;
  readonly className?: string;
}

/** A modal panel over a scrim. Focus stays inside and returns to where it was. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  size = 'sm',
  children,
  actions,
  dismissible = true,
  className,
}: DialogProps) {
  useModalFlag(open);
  return (
    <Base.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && !dismissible && details.reason !== 'close-press') return;
        onOpenChange(next);
      }}
    >
      <Base.Portal>
        <Base.Backdrop className="ui-backdrop" />
        <Base.Viewport className="ui-dialog-viewport">
          <Base.Popup className={cx('ui-dialog', className)} data-size={size}>
            <div className="ui-dialog-head">
              <Base.Title className="ui-dialog-title">{title}</Base.Title>
              {description !== undefined && (
                <Base.Description className="ui-dialog-text">{description}</Base.Description>
              )}
            </div>
            {children !== undefined && <div className="ui-dialog-body">{children}</div>}
            {actions !== undefined ? (
              <div className="ui-dialog-actions">{actions}</div>
            ) : (
              <div className="ui-dialog-foot" />
            )}
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}
