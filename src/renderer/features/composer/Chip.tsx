import { memo } from 'react';
import { mediaKindOf } from '../../../shared/media';
import { useStrings } from '../../lib/i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { clipLength, noteLabel, pictureOf } from './attachments';
import { composerStrings } from './strings';
import type { ComposerChip } from './types';

export interface ChipBodyProps {
  readonly chip: ComposerChip;
  readonly onRemove: (id: string) => void;
  readonly onExpand: (id: string) => void;
  /** A picture pressed: shown large. */
  readonly onView: (id: string) => void;
}

function glyphOf(chip: ComposerChip): IconName {
  switch (chip.kind) {
    case 'mention':
      return chip.folder ? 'folder' : 'at-sign';
    case 'file':
      if (chip.folder) return 'folder';
      return mediaKindOf(chip.path) === 'video' ? 'video' : 'file';
    case 'image':
      return 'image';
    case 'text':
      return 'clipboard';
    case 'note':
      return 'message-square-text';
  }
}

const count = new Intl.NumberFormat();

/** Keeps the caret in the text when a control inside a chip is pressed. */
function keepFocus(event: { preventDefault(): void }): void {
  event.preventDefault();
}

/**
 * The inside of a chip. A picture is the picture itself, as large as a thumbnail of the thread:
 * a press shows it large, its cross takes it out, its name is in the tooltip. Anything else is a
 * glyph that says what it is, its name, and under the pointer a way to take it out; where it is
 * on disk, or how much text it folds, is in the tooltip.
 */
export const ChipBody = memo(function ChipBody({
  chip,
  onRemove,
  onExpand,
  onView,
}: ChipBodyProps) {
  const s = useStrings(composerStrings);
  const name =
    chip.kind === 'text'
      ? s.pastedText
      : chip.kind === 'note'
        ? noteLabel(chip.selection)
        : chip.name;
  const shown = pictureOf(chip);
  if (shown !== null) {
    return (
      <Tooltip label={name} side="top">
        <span className="composer-chip-picture">
          <button
            type="button"
            tabIndex={-1}
            className="composer-chip-view"
            aria-label={s.viewPicture(name)}
            onMouseDown={keepFocus}
            onClick={() => onView(chip.id)}
          >
            <img src={shown} alt="" draggable={false} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            className="composer-chip-remove"
            aria-label={s.removeChip(name)}
            onMouseDown={keepFocus}
            onClick={() => onRemove(chip.id)}
          >
            <Icon name="x" size={12} />
          </button>
        </span>
      </Tooltip>
    );
  }
  // A frame of a clip.
  const picture = chip.kind === 'file' ? (chip.clip?.thumb ?? null) : null;
  const seconds = chip.kind === 'file' ? (chip.clip?.seconds ?? null) : null;
  let tip: React.ReactNode;
  if (chip.kind === 'text') {
    const lines = chip.text.split('\n').length;
    tip = s.pastedDetail(count.format(chip.text.length), count.format(lines));
  } else if (chip.kind === 'note') {
    // The note itself; the file and its lines when the lines were picked with no note.
    tip = chip.selection.note?.trim() || chip.selection.path;
  } else if (picture !== null) {
    tip = (
      <span className="composer-preview">
        <img src={picture} alt="" />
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
          {picture !== null ? (
            <img src={picture} alt="" />
          ) : (
            <Icon name={glyphOf(chip)} size={12} />
          )}
          <Icon name="x" size={12} className="composer-chip-x" />
        </button>
        <span className="composer-chip-label">{name}</span>
        {seconds !== null && <span className="composer-chip-length">{clipLength(seconds)}</span>}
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
