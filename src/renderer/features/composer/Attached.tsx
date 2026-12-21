import { memo, useLayoutEffect, useRef, useState } from 'react';
import { mediaKindOf } from '../../../shared/media';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { endingOf, FileTile, PictureTile } from '../../ui/Tile';
import { fileGlyph } from '../thread/media/FileCard';
import { clipLength, isClip, tileOf } from './attachments';
import { keepFocus, removeOnKey } from './Chip';
import { settleInto } from './settle';
import { composerStrings } from './strings';
import type { Arrival, ComposerChip } from './types';

export interface AttachedProps {
  /** The files and pictures of the message, in the order they came. */
  readonly chips: readonly ComposerChip[];
  /** What was just handed over and is still being read: each has its place already. */
  readonly arriving: readonly Arrival[];
  readonly onRemove: (id: string) => void;
  /** A picture pressed: shown large. */
  readonly onView: (id: string) => void;
  /** A message taken up again is in the box: one quiet line says so, and its cross lets it go. */
  readonly onStopEditing?: (() => void) | undefined;
}

/**
 * What the message attaches, on its own row above the text and starting at the text's edge: a
 * picture (or a clip's frame) as a square tile, any other file as a tile as tall, with its name
 * and what it is. Each has its place the moment it is let go over the chat, before it has been
 * read, and keeps it: the picture comes in where its tile already stands. The row wraps; when
 * one is taken out the others close the gap. Nothing is drawn while there is nothing.
 */
export const Attached = memo(function Attached({
  chips,
  arriving,
  onRemove,
  onView,
  onStopEditing,
}: AttachedProps) {
  const s = useStrings(composerStrings);
  /** Pictures that could not be drawn (the file is gone): each is the tile of any other file. */
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const row = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<Element, { readonly x: number; readonly y: number }>());
  const count = chips.length + arriving.length;
  const before = useRef(count);
  useLayoutEffect(() => {
    const element = row.current;
    const last = places.current;
    const next = new Map<Element, { x: number; y: number }>();
    const fewer = count < before.current;
    before.current = count;
    for (const tile of element?.children ?? []) {
      const place = { x: (tile as HTMLElement).offsetLeft, y: (tile as HTMLElement).offsetTop };
      next.set(tile, place);
      const was = last.get(tile);
      if (fewer && was !== undefined) settleInto(tile, was.x - place.x, was.y - place.y);
    }
    places.current = next;
  }, [count]);
  if (count === 0 && onStopEditing === undefined) return null;
  const onBroken = (id: string): void => setBroken((now) => new Set(now).add(id));
  // One list, keyed by the file: what was arriving becomes a chip in the element it already has.
  const entries: EntryProps[] = [];
  for (const chip of chips) {
    if (chip.kind !== 'file' && chip.kind !== 'image') continue;
    const src = broken.has(chip.id) ? null : tileOf(chip);
    entries.push({
      id: chip.id,
      name: chip.name,
      path: chip.path,
      src,
      kind: src === null ? 'file' : isClip(chip) ? 'clip' : 'picture',
      folder: chip.kind === 'file' && chip.folder,
      seconds: chip.kind === 'file' ? (chip.clip?.seconds ?? null) : null,
      arriving: false,
      onRemove,
      onView,
      onBroken,
    });
  }
  for (const entry of arriving) {
    entries.push({
      id: entry.id,
      name: entry.name,
      path: '',
      src: entry.src,
      kind: entry.kind === 'folder' || broken.has(entry.id) ? 'file' : entry.kind,
      folder: entry.kind === 'folder',
      seconds: null,
      arriving: true,
      onRemove,
      onView,
      onBroken,
    });
  }
  return (
    <div ref={row} className="composer-attached">
      {onStopEditing !== undefined && (
        <span className="composer-editing">
          <Icon name="pencil" size={14} />
          <span>{s.editing}</span>
          <IconButton
            label={s.stopEditing}
            icon="x"
            size={24}
            tooltipSide="top"
            onClick={onStopEditing}
          />
        </span>
      )}
      {entries.map((entry) => (
        <Entry key={entry.id} {...entry} />
      ))}
    </div>
  );
});

interface EntryProps {
  readonly id: string;
  readonly name: string;
  /** Where it is on disk; empty while it is not known yet. */
  readonly path: string;
  readonly src: string | null;
  /** What it is drawn as: a picture, a frame of a clip, or a file by its name. */
  readonly kind: 'picture' | 'clip' | 'file';
  readonly folder: boolean;
  readonly seconds: number | null;
  readonly arriving: boolean;
  readonly onRemove: (id: string) => void;
  readonly onView: (id: string) => void;
  readonly onBroken: (id: string) => void;
}

/**
 * One of them. A picture opens large when pressed; the cross on its corner takes it out, and so
 * does Delete with the keyboard's focus on it. A clip and a file have nothing to open here: their
 * cross is their stop for the keys.
 */
function Entry({
  id,
  name,
  path,
  src,
  kind,
  folder,
  seconds,
  arriving,
  onRemove,
  onView,
  onBroken,
}: EntryProps) {
  const s = useStrings(composerStrings);
  const remove = (): void => onRemove(id);
  const common = {
    arriving,
    onRemove: remove,
    removeLabel: s.removeChip(name),
    onMouseDown: keepFocus,
  };
  if (kind === 'file') {
    return (
      <FileTile
        {...common}
        label={name}
        tip={path === '' ? name : path}
        name={name}
        kind={folder ? s.folder : endingOf(name) === '' ? s.file : endingOf(name)}
        icon={folder ? 'folder' : fileGlyph(name, mediaKindOf(name))}
      />
    );
  }
  const clip = kind === 'clip';
  return (
    <PictureTile
      {...common}
      label={clip ? name : s.viewPicture(name)}
      tip={name}
      src={src}
      clip={clip}
      onFailed={() => onBroken(id)}
      length={seconds === null ? null : clipLength(seconds)}
      {...(clip ? {} : { onPress: () => onView(id), onKeyDown: removeOnKey(remove) })}
    />
  );
}
