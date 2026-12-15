import { type KeyboardEvent, useRef } from 'react';
import type { ControlOption, SessionControl } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { Tooltip } from '../../../ui/Tooltip';
import { composerStrings } from '../strings';
import { type ControlScope, noteOf, useNoteText } from './parts';

/** The first option at or after `from`, walking by `step`, that can be picked. */
export function nextPickable(
  options: readonly ControlOption[],
  from: number,
  step: 1 | -1,
): number {
  const count = options.length;
  for (let n = 0; n < count; n++) {
    const index = (((from + step * n) % count) + count) % count;
    if (options[index]?.unavailable === null) return index;
  }
  return -1;
}

/** The tool's effort-like control: its own values in a row, under its own noun. */
export function EffortRow({
  control,
  scope,
  onPick,
}: {
  readonly control: SessionControl;
  readonly scope: ControlScope;
  readonly onPick: (control: SessionControl, id: string) => void;
}) {
  const s = useStrings(composerStrings);
  const note = useNoteText()(noteOf(control, scope));
  const row = useRef<HTMLDivElement>(null);
  const checked = control.options.findIndex((option) => option.id === control.value);

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const from = control.options.findIndex(
      (option) => option.id === (event.target as HTMLElement).dataset.value,
    );
    const next = nextPickable(control.options, from + step, step);
    const option = control.options[next];
    if (option === undefined) return;
    onPick(control, option.id);
    row.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(option.id)}"]`)?.focus();
  };

  return (
    <div className="composer-effort">
      <div className="ui-menu-label">
        {note === null ? control.label : s.withNote(control.label, note)}
      </div>
      <div
        ref={row}
        className="composer-values"
        role="radiogroup"
        aria-label={control.label}
        onKeyDown={onKey}
      >
        {control.options.map((option, index) => {
          const tip = option.unavailable ?? option.hint;
          const value = (
            // biome-ignore lint/a11y/useSemanticElements: radio inputs cannot be drawn as words in a row
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={option.id === control.value}
              aria-disabled={option.unavailable !== null || undefined}
              tabIndex={index === Math.max(0, checked) ? 0 : -1}
              className="composer-value"
              data-value={option.id}
              onClick={() => onPick(control, option.id)}
            >
              {option.label}
            </button>
          );
          return tip === null ? (
            value
          ) : (
            <Tooltip key={option.id} label={tip} side="top">
              {value}
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
