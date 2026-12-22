import { Dialog as Base } from '@base-ui/react/dialog';
import { type ReactNode, type RefObject, useRef } from 'react';
import { cx } from './cx';
import { useModalFlag } from './modal-state';
import { FORM_WIDTH, QUESTION_WIDTH, useOverMain } from './over-main';

export interface DialogProps {
  readonly open: boolean;
  /**
   * `reason` says what asked: `escape-key`, `outside-press`, `close-press`…
   * A workspace that peels its own layers on Escape decides with it.
   */
  readonly onOpenChange: (open: boolean, reason?: string) => void;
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
  /**
   * A workspace lays itself out: the children fill the panel edge to edge and
   * the title is only read aloud (the workspace shows its own headings).
   */
  readonly bare?: boolean;
  /**
   * What takes the focus when it opens; the first control otherwise. `panel`: the dialog itself,
   * for a workspace that opens to be read (no field of it asks for the eye).
   */
  readonly initialFocus?: RefObject<HTMLElement | null> | 'panel';
  readonly className?: string;
}

/** How wide each size wants to be (floating.css); a workspace takes the window. */
const WIDTHS = { sm: QUESTION_WIDTH, md: FORM_WIDTH, lg: null } as const;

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
  bare,
  initialFocus,
  className,
}: DialogProps) {
  useModalFlag(open);
  const place = useOverMain(open, WIDTHS[size]);
  const panel = useRef<HTMLDivElement>(null);
  return (
    <Base.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && !dismissible && details.reason !== 'close-press') return;
        onOpenChange(next, details.reason);
      }}
    >
      <Base.Portal>
        <Base.Backdrop className="ui-backdrop" />
        <Base.Viewport className="ui-dialog-viewport" style={place}>
          <Base.Popup
            ref={panel}
            className={cx('ui-dialog ui-glass', className)}
            data-weight="dialog"
            data-size={size}
            data-bare={bare ? '' : undefined}
            {...(initialFocus === undefined
              ? {}
              : { initialFocus: initialFocus === 'panel' ? panel : initialFocus })}
          >
            {bare ? (
              <>
                <Base.Title className="ui-dialog-title" data-hidden="">
                  {title}
                </Base.Title>
                {children}
              </>
            ) : (
              <>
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
              </>
            )}
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}
