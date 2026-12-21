import { type KeyboardEvent, memo } from 'react';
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
  /**
   * Its glyph, which takes it out, is reached with Tab: a file in the row above the text. In the
   * text the caret reaches a chip, and the glyph stays out of the way of the keys.
   */
  readonly focusable?: boolean;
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
export function keepFocus(event: { preventDefault(): void }): void {
  event.preventDefault();
}

/**
 * The inside of a chip: a glyph that says what it is, its name, and under the pointer (or on the
 * keyboard's focus) a way to take it out; where it is on disk, or how much text it folds, is in
 * the tooltip. A picture is not a chip: it is a tile of the row above the text (`Attached.tsx`).
 */
export const ChipBody = memo(function ChipBody({
  chip,
  onRemove,
  onExpand,
  focusable = false,
}: ChipBodyProps) {
  const s = useStrings(composerStrings);
  const name =
    chip.kind === 'text'
      ? s.pastedText
      : chip.kind === 'note'
        ? noteLabel(chip.selection)
        : chip.name;
  // A frame of a clip, or the picture of one sent as its path.
  const picture = chip.kind === 'file' ? (chip.clip?.thumb ?? pictureOf(chip)) : null;
  const seconds = chip.kind === 'file' ? (chip.clip?.seconds ?? null) : null;
  let tip: React.ReactNode;
  if (chip.kind === 'text') {
    const lines = chip.text.split('\n').length;
    tip = s.pastedDetail(count.format(chip.text.length), count.format(lines));
  } else if (chip.kind === 'note') {
    // The note itself; the file and its lines when the lines were picked with no note.
    tip = chip.selection.note?.trim() || chip.selection.path;
  } else if (picture !== null && chip.kind === 'file') {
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
          tabIndex={focusable ? 0 : -1}
          className="composer-chip-lead"
          aria-label={s.removeChip(name)}
          onMouseDown={keepFocus}
          onClick={() => onRemove(chip.id)}
          onKeyDown={focusable ? removeOnKey(() => onRemove(chip.id)) : undefined}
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

/** Delete or Backspace on what has the focus takes it out, as they would in the text. */
export function removeOnKey(remove: () => void) {
  return (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    remove();
  };
}
