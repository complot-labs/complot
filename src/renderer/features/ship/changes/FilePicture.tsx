import { useEffect, useState } from 'react';
import type { DiffFile } from '../../../../shared/git';
import { host } from '../../../lib/host';
import { Spinner } from '../../../ui';
import { ImageViewer } from '../../thread/ProseImage';
import type { ShipWords } from '../strings';
import { type PictureSide, sidesOf } from './picture';

/**
 * A changed picture, seen instead of named: what it is now, or both sides when
 * it was changed. Its row has one height whatever the picture's own, so the
 * list knows where everything stands before any of them is read.
 */

export interface FilePictureProps {
  readonly folder: string;
  readonly file: DiffFile;
  /** The two sides of what is compared, as commits or trees (`to` null: the working tree). */
  readonly from: string | null;
  readonly to: string | null;
  /** Grows when the working tree was written: its side is read again. */
  readonly stamp: string;
  readonly words: ShipWords;
}

/** The last ones read: scrolled away and back, a picture does not blink. */
const KEPT = 12;
/** A longer source than this is read again each time instead of being kept. */
const KEPT_CHARS = 4_000_000;
const kept = new Map<string, string>();

function keep(key: string, source: string): void {
  if (source.length > KEPT_CHARS) return;
  kept.delete(key);
  kept.set(key, source);
  if (kept.size > KEPT) {
    const oldest = kept.keys().next();
    if (oldest.done !== true) kept.delete(oldest.value);
  }
}

export function FilePicture({ folder, file, from, to, stamp, words: s }: FilePictureProps) {
  const sides = sidesOf(file, from, to);
  const both = sides.length > 1;
  return (
    <span className="ship-pictures" data-ship="picture">
      {sides.map((side, index) => (
        <Picture
          key={side.ref ?? ''}
          folder={folder}
          side={side}
          stamp={side.ref === null ? stamp : ''}
          label={both ? (index === 0 ? s.pictureBefore : s.pictureAfter) : null}
          words={s}
        />
      ))}
    </span>
  );
}

interface PictureProps {
  readonly folder: string;
  readonly side: PictureSide;
  readonly stamp: string;
  readonly label: string | null;
  readonly words: ShipWords;
}

function Picture({ folder, side, stamp, label, words: s }: PictureProps) {
  const { ref, path } = side;
  const key = `${folder}|${ref ?? ''}|${stamp}|${path}`;
  /** Undefined while it is read for the first time; null when it cannot be drawn. */
  const [source, setSource] = useState<string | null | undefined>(() => kept.get(key));
  const [viewing, setViewing] = useState(false);

  useEffect(() => {
    let live = true;
    const known = kept.get(key);
    if (known !== undefined) {
      setSource(known);
      return;
    }
    // What was seen stays until the new one is in.
    host
      .call('git.picture', { folder, ref, path })
      .then((picture) => {
        if (picture !== null) keep(key, picture.dataUrl);
        if (live) setSource(picture?.dataUrl ?? null);
      })
      .catch(() => {
        if (live) setSource(null);
      });
    return () => {
      live = false;
    };
  }, [folder, ref, path, key]);

  const name = path.slice(path.lastIndexOf('/') + 1);
  return (
    <span className="ship-picture">
      {label !== null && <span className="ship-picture-side">{label}</span>}
      {source === undefined ? (
        <Spinner size={14} />
      ) : source === null ? (
        s.binaryFile
      ) : (
        <button
          type="button"
          className="ship-picture-open"
          aria-label={label === null ? name : `${label}: ${name}`}
          onClick={() => setViewing(true)}
        >
          <img src={source} alt="" draggable={false} onError={() => setSource(null)} />
        </button>
      )}
      {viewing && source != null && (
        <ImageViewer open onOpenChange={setViewing} src={source} name={name} />
      )}
    </span>
  );
}
