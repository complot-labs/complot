import { memo } from 'react';
import { useStrings } from '../../lib/i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { composerStrings } from './strings';
import type { ComposerChip } from './types';

export interface ChipBodyProps {
  readonly chip: ComposerChip;
  readonly onRemove: (id: string) => void;
  readonly onExpand: (id: string) => void;
}

function glyphOf(chip: ComposerChip): IconName {
  switch (chip.kind) {
    case 'mention':
      return chip.folder ? 'folder' : 'at-sign';
    case 'file':
      return chip.folder ? 'folder' : 'file';
    case 'image':
      return 'image';
    case 'text':
      return 'clipboard';
  }
}

const count = new Intl.NumberFormat();

/** Keeps the caret in the text when a control inside a chip is pressed. */
function keepFocus(event: { preventDefault(): void }): void {
  event.preventDefault();
}

/**
 * The inside of a chip: a glyph that says what it is (the picture itself for
 * an image), its name, and under the pointer a way to take it out. Where it
 * is on disk, or how much text it folds, is in the tooltip.
 */
export const ChipBody = memo(function ChipBody({ chip, onRemove, onExpand }: ChipBodyProps) {
  const s = useStrings(composerStrings);
  const name = chip.kind === 'text' ? s.pastedText : chip.name;
  let tip: React.ReactNode;
  if (chip.kind === 'text') {
    const lines = chip.text.split('\n').length;
    tip = s.pastedDetail(count.format(chip.text.length), count.format(lines));
  } else if (chip.kind === 'image' && chip.thumb !== null) {
    tip = (
      <span className="composer-preview">
        <img src={chip.thumb} alt="" />
        <span>{chip.path}</span>
      </span>
    );
  } else {
    tip = chip.path;
  }
  return (
    <Tooltip label={tip} side="top">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a double click is a second way to expand; the button beside it is the first */}
      <span
        className="composer-chip-body"
        onDoubleClick={chip.kind === 'text' ? () => onExpand(chip.id) : undefined}
      >
        <button
          type="button"
          tabIndex={-1}
          className="composer-chip-lead"
          aria-label={s.removeChip(name)}
          onMouseDown={keepFocus}
          onClick={() => onRemove(chip.id)}
        >
          {chip.kind === 'image' && chip.thumb !== null ? (
            <img src={chip.thumb} alt="" />
          ) : (
            <Icon name={glyphOf(chip)} size={12} />
          )}
          <Icon name="x" size={12} className="composer-chip-x" />
        </button>
        <span className="composer-chip-label">{name}</span>
        {chip.kind === 'text' && (
          <button
            type="button"
            tabIndex={-1}
            className="composer-chip-more"
            aria-label={s.expand}
            onMouseDown={keepFocus}
            onClick={() => onExpand(chip.id)}
          >
            <Icon name="maximize" size={12} />
          </button>
        )}
      </span>
    </Tooltip>
  );
});
