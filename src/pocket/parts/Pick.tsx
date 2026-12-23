import { type ReactNode, useState } from 'react';
import { Icon } from '../../renderer/ui/Icon';
import { keepField } from './bits';
import { Sheet } from './Sheet';

export interface Option {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly group?: string | null;
}

interface PickProps {
  /** What is chosen, for the sheet and for a screen reader. */
  readonly label: string;
  readonly icon: ReactNode;
  /** The word on the chip: what is chosen now. */
  readonly now: string;
  readonly value: string | null;
  readonly options: readonly Option[];
  readonly onPick: (id: string) => void;
}

/** A chip that opens a sheet with what it can be. With nothing else to be, it only says it. */
export function Pick({ label, icon, now, value, options, onPick }: PickProps) {
  const [open, setOpen] = useState(false);
  const others = options.some((option) => option.id !== value);
  if (!others) {
    return (
      <span className="pk-chip" data-still="">
        {icon}
        <span>{now}</span>
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className="pk-chip"
        aria-haspopup="dialog"
        aria-label={`${label}: ${now}`}
        onPointerDown={keepField}
        onClick={() => setOpen(true)}
      >
        {icon}
        <span>{now}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} label={label}>
        <h2 className="pk-sheet-title">{label}</h2>
        <Choices
          label={label}
          value={value}
          options={options}
          onPick={(id) => {
            setOpen(false);
            if (id !== value) onPick(id);
          }}
        />
      </Sheet>
    </>
  );
}

interface ChoicesProps {
  readonly label: string;
  readonly value: string | null;
  readonly options: readonly Option[];
  readonly onPick: (id: string) => void;
}

/** What a sheet offers to choose from, under the headings its tool gives them. */
export function Choices({ label, value, options, onPick }: ChoicesProps) {
  let group: string | null = null;
  return (
    <div className="pk-choices" role="listbox" aria-label={label}>
      {options.map((option) => {
        const heads = option.group != null && option.group !== group;
        group = option.group ?? group;
        return (
          <div key={option.id} role="presentation">
            {heads && <h3>{option.group}</h3>}
            <button
              type="button"
              role="option"
              aria-selected={option.id === value}
              onPointerDown={keepField}
              onClick={() => onPick(option.id)}
            >
              {option.icon}
              <span className="pk-choice">{option.label}</span>
              {option.id === value && <Icon name="check" size={20} />}
            </button>
          </div>
        );
      })}
    </div>
  );
}
