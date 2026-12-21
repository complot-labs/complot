import { memo, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Tooltip } from '../../ui/Tooltip';
import { clipLength, tileOf } from './attachments';
import { ChipBody, keepFocus, removeOnKey } from './Chip';
import { composerStrings } from './strings';
import type { ComposerChip } from './types';

export interface AttachedProps {
  /** The files and pictures of the message, in the order they came. */
  readonly chips: readonly ComposerChip[];
  readonly onRemove: (id: string) => void;
  /** A picture pressed: shown large. */
  readonly onView: (id: string) => void;
  /** A message taken up again is in the box: one quiet line says so, and its cross lets it go. */
  readonly onStopEditing?: (() => void) | undefined;
}

const noExpand = (): void => undefined;

/** The same file with no picture of it. */
function plain(chip: ComposerChip): ComposerChip {
  if (chip.kind !== 'file') return chip;
  const { kind, id, path, name, folder } = chip;
  return { kind, id, path, name, folder };
}

/**
 * What the message attaches, on its own row above the text and starting at the text's edge: a
 * picture (or a clip's frame) as a square tile, any other file as the compact chip it is in the
 * text, centred on the tiles' height. The row wraps. Nothing is drawn while there is nothing.
 */
export const Attached = memo(function Attached({
  chips,
  onRemove,
  onView,
  onStopEditing,
}: AttachedProps) {
  const s = useStrings(composerStrings);
  /** Pictures that could not be drawn (the file is gone): each is the chip of any other file. */
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  if (chips.length === 0 && onStopEditing === undefined) return null;
  return (
    <div className="composer-attached">
      {onStopEditing !== undefined && (
        <span className="composer-editing">
          {s.editing}
          <IconButton
            label={s.stopEditing}
            icon="x"
            size={24}
            tooltipSide="top"
            onClick={onStopEditing}
          />
        </span>
      )}
      {chips.map((chip) => {
        const gone = broken.has(chip.id);
        const src = gone ? null : tileOf(chip);
        if (src !== null) {
          return (
            <Tile
              key={chip.id}
              chip={chip}
              src={src}
              onRemove={onRemove}
              onView={onView}
              onBroken={() => setBroken((before) => new Set(before).add(chip.id))}
            />
          );
        }
        return (
          <span key={chip.id} className="composer-chip" data-kind={chip.kind}>
            <ChipBody
              chip={gone ? plain(chip) : chip}
              onRemove={onRemove}
              onExpand={noExpand}
              focusable
            />
          </span>
        );
      })}
    </div>
  );
});

/**
 * One picture: pressed, it opens large; its cross, on its top right corner, shows under the
 * pointer and while the tile has the keyboard's focus, where Delete takes it out too. A clip has
 * no large view here: its frame, a play mark, and the cross as its one stop for the keyboard.
 */
function Tile({
  chip,
  src,
  onRemove,
  onView,
  onBroken,
}: {
  readonly chip: ComposerChip;
  readonly src: string;
  readonly onRemove: (id: string) => void;
  readonly onView: (id: string) => void;
  readonly onBroken: () => void;
}) {
  const s = useStrings(composerStrings);
  const name = chip.kind === 'file' || chip.kind === 'image' ? chip.name : '';
  const seconds = chip.kind === 'file' ? (chip.clip?.seconds ?? null) : null;
  const clip = chip.kind === 'file' && chip.clip !== undefined;
  const remove = (): void => onRemove(chip.id);
  return (
    <Tooltip label={seconds === null ? name : `${name} · ${clipLength(seconds)}`} side="top">
      <span className="composer-tile" data-clip={clip ? '' : undefined}>
        {clip ? (
          <span className="composer-tile-face" role="img" aria-label={name}>
            <img src={src} alt="" draggable={false} />
            <span className="composer-tile-play" aria-hidden="true">
              <Icon name="play" size={12} />
            </span>
          </span>
        ) : (
          <button
            type="button"
            className="composer-tile-face"
            aria-label={s.viewPicture(name)}
            onMouseDown={keepFocus}
            onClick={() => onView(chip.id)}
            onKeyDown={removeOnKey(remove)}
          >
            <img src={src} alt="" draggable={false} onError={onBroken} />
          </button>
        )}
        <button
          type="button"
          tabIndex={clip ? 0 : -1}
          className="composer-tile-remove"
          aria-label={s.removeChip(name)}
          onMouseDown={keepFocus}
          onClick={remove}
        >
          <Icon name="x" size={12} />
        </button>
      </span>
    </Tooltip>
  );
}
