import { type KeyboardEvent, useRef } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Icon, Tooltip } from '../../../ui';
import { gridStrings } from './strings';

export interface PageMark {
  /** The names of what is on it. */
  readonly names: string;
  /** Something on it waits for the person. */
  readonly needs: boolean;
}

export interface PagesProps {
  readonly marks: readonly PageMark[];
  readonly at: number;
  /** Something is being carried: the marks are places to let it go, and `+` is one more. */
  readonly lifting: boolean;
  /** The one it would land on; one past the last is `+`. */
  readonly over: number | null;
  /** How long the mark of the page on screen takes to the next one. */
  readonly ms: number;
  readonly onTurn: (at: number, byKey: boolean) => void;
}

/** The pages: quiet marks under the terminals, large ones while something is carried. */
export function Pages({ marks, at, lifting, over, ms, onTurn }: PagesProps) {
  const s = useStrings(gridStrings);
  const list = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const to = {
      ArrowRight: (at + 1) % marks.length,
      ArrowLeft: (at - 1 + marks.length) % marks.length,
      Home: 0,
      End: marks.length - 1,
    }[event.key];
    if (to === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    onTurn(to, true);
  };

  return (
    <div className="desk-pages" data-lifting={lifting ? '' : undefined}>
      <div className={lifting ? 'ui-glass' : undefined}>
        <div
          ref={list}
          role="tablist"
          aria-label={s.pages}
          className="desk-marks"
          onKeyDown={onKeyDown}
        >
          {marks.map((mark, index) => (
            <Tooltip
              // biome-ignore lint/suspicious/noArrayIndexKey: a page is its place among them
              key={index}
              side="top"
              label={mark.names}
              disabled={lifting}
            >
              <button
                type="button"
                role="tab"
                aria-label={s.page(index + 1)}
                aria-selected={index === at}
                tabIndex={index === at ? 0 : -1}
                className="desk-mark"
                data-desk-page={index}
                data-needs={mark.needs ? '' : undefined}
                data-over={over === index ? '' : undefined}
                onClick={(event) => onTurn(index, event.detail === 0)}
              >
                <span>{index + 1}</span>
              </button>
            </Tooltip>
          ))}
          {!lifting && (
            <i
              className="desk-mark-here"
              aria-hidden="true"
              style={{ translate: `${at * 100}% 0`, transitionDuration: `${ms}ms` }}
            />
          )}
        </div>
        {lifting && (
          <span
            className="desk-mark"
            data-desk-page={marks.length}
            data-over={over === marks.length ? '' : undefined}
          >
            <Icon name="plus" size={14} />
          </span>
        )}
      </div>
    </div>
  );
}
