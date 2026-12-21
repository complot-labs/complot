import { type KeyboardEvent, type MouseEvent, type ReactNode, useState } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';
import { lookOfImage, PLAIN_LOOK, type TileLook } from './tile-look';

interface TileCommon {
  /** Said to assistive technology. */
  readonly label: string;
  /** Its tooltip: the name, and where it is when that is worth saying. */
  readonly tip?: ReactNode;
  /** Pressed: shown large, or opened. Without it the tile is not a control. */
  readonly onPress?: () => void;
  readonly onMouseDown?: (event: MouseEvent) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  /** Takes it out: a cross on its top right corner, under the pointer or with the keyboard's focus. */
  readonly onRemove?: () => void;
  readonly removeLabel?: string;
  /** It arrives now, in front of the person: it settles into place once. */
  readonly arriving?: boolean;
}

export interface PictureTileProps extends TileCommon {
  /** The picture; `null` while it is on its way. */
  readonly src: string | null;
  /** A clip: its frame carries the mark that says it plays… */
  readonly clip?: boolean;
  /** …and its length, as a player writes it. */
  readonly length?: string | null;
  readonly onFailed?: () => void;
}

/**
 * A picture the person attached, as a square of 64 px: the same in the message box and in the
 * sent message. It fills the square; a tall one keeps its top, an icon its own size, and one
 * with nothing behind it is seen whole on a plate its ink reads on (`tile-look.ts`). A hairline
 * lies over it, so a dark picture on a dark box keeps its shape.
 */
export function PictureTile({
  src,
  clip = false,
  length = null,
  onFailed,
  ...common
}: PictureTileProps) {
  const [look, setLook] = useState<TileLook>(PLAIN_LOOK);
  const [shown, setShown] = useState(false);
  return (
    <Tile {...common} kind="picture">
      <span
        className="ui-tile-picture"
        data-fit={look.fit}
        data-focus={look.focus}
        data-plate={look.plate ?? undefined}
        data-shown={shown ? '' : undefined}
      >
        {src !== null && (
          <img
            src={src}
            alt=""
            crossOrigin="anonymous"
            decoding="async"
            draggable={false}
            onLoad={(event) => {
              setLook(lookOfImage(event.currentTarget));
              setShown(true);
            }}
            onError={onFailed}
          />
        )}
      </span>
      {!shown && (
        <span className="ui-tile-wait">
          <Spinner size={14} />
        </span>
      )}
      {shown && clip && (
        <span className="ui-tile-play" aria-hidden="true">
          <Icon name="play" size={12} />
        </span>
      )}
      {shown && length !== null && <span className="ui-tile-length">{length}</span>}
    </Tile>
  );
}

export interface FileTileProps extends TileCommon {
  readonly name: string;
  /** What it is, short: "PDF", "Folder". */
  readonly kind: string;
  readonly icon: IconName;
}

/** Any other file: as tall as a picture beside it, its glyph, its name and what it is. */
export function FileTile({ name, kind, icon, ...common }: FileTileProps) {
  return (
    <Tile {...common} kind="file">
      <span className="ui-tile-glyph">
        <Icon name={icon} size={16} />
      </span>
      <span className="ui-tile-text">
        <span className="ui-tile-name">{name}</span>
        <span className="ui-tile-kind">{kind}</span>
      </span>
    </Tile>
  );
}

/** The short name of what a file is, by its ending: "PDF", "CSV"; empty when it has none. */
export function endingOf(name: string): string {
  const ending = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? '';
  return ending.toUpperCase();
}

function Tile({
  kind,
  label,
  tip,
  onPress,
  onMouseDown,
  onKeyDown,
  onRemove,
  removeLabel,
  arriving = false,
  children,
}: TileCommon & { readonly kind: 'picture' | 'file'; readonly children: ReactNode }) {
  // The arrival is the tile's first moment: what it is told later never cuts it short.
  const [enters] = useState(arriving);
  return (
    <Tooltip label={tip ?? label} side="top">
      <span className="ui-tile" data-kind={kind} data-enter={enters ? '' : undefined}>
        {onPress === undefined ? (
          <span className={cx('ui-tile-face', 'ui-tile-still')} role="img" aria-label={label}>
            {children}
          </span>
        ) : (
          <button
            type="button"
            className="ui-tile-face"
            aria-label={label}
            onMouseDown={onMouseDown}
            onClick={onPress}
            onKeyDown={onKeyDown}
          >
            {children}
          </button>
        )}
        {onRemove !== undefined && (
          <button
            type="button"
            // The face is the stop for the keys, where Delete takes it out; without one, this is.
            tabIndex={onPress === undefined ? 0 : -1}
            className="ui-tile-remove"
            aria-label={removeLabel}
            onMouseDown={onMouseDown}
            onClick={onRemove}
          >
            <Icon name="x" size={12} />
          </button>
        )}
      </span>
    </Tooltip>
  );
}
