import { memo, useState } from 'react';
import type { MediaKind } from '../../../../shared/media';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { BOX, type BoxSize, thumbPixels, useImageSrc } from './source';
import { mediaStrings } from './strings';
import { useOpenInViewer } from './viewer-context';

export interface MediaThumbProps {
  readonly path: string;
  readonly name: string;
  readonly kind: MediaKind;
  /** It arrived as bytes and lives in the app's store, which may have let it go. */
  readonly stored?: boolean;
  readonly size: BoxSize;
}

/**
 * One picture, clip or sound as a fixed box: the page never moves when it
 * arrives. Pictures load a thumbnail, lazily and decoded off the main path;
 * the original is read only by the viewer. A picture that is gone (or that
 * the store let go) is a quiet tile that says so.
 */
export const MediaThumb = memo(function MediaThumb({
  path,
  name,
  kind,
  stored = false,
  size,
}: MediaThumbProps) {
  const s = useStrings(mediaStrings);
  const box = BOX[size];
  const drawn = kind === 'image' || kind === 'video';
  const src = useImageSrc(drawn ? path : '', drawn ? thumbPixels(size) : null);
  const [failed, setFailed] = useState<string | null>(null);
  // A clip the system draws no thumbnail of (WebM): its own first frame, from the file.
  const clip = useImageSrc(kind === 'video' ? path : '');
  const [clipFailed, setClipFailed] = useState(false);
  const open = useOpenInViewer();
  const broken = src !== undefined && failed === src;
  const small = size === 'strip' || size === 'tile';

  if (kind === 'image' && (src === undefined || broken)) {
    const why = stored ? s.notKept : s.notFound;
    return (
      <span
        className="md-thumb"
        data-size={size}
        data-missing=""
        role="img"
        aria-label={`${name}: ${why}`}
        title={`${name} · ${why}`}
      >
        <Icon name="image-off" size={small ? 14 : 16} />
        {!small && <span className="md-thumb-note">{why}</span>}
      </span>
    );
  }

  const frame = kind === 'video' && broken && clip !== undefined && !clipFailed;
  const picture = frame ? (
    <video
      src={clip}
      preload="metadata"
      muted
      playsInline
      tabIndex={-1}
      aria-hidden="true"
      onError={() => setClipFailed(true)}
    />
  ) : src !== undefined && !broken ? (
    <img
      src={src}
      alt=""
      width={box.width}
      height={box.height}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(src)}
    />
  ) : (
    <span className="md-thumb-glyph">
      <Icon
        name={kind === 'audio' ? 'audio-lines' : kind === 'video' ? 'video' : 'file'}
        size={small ? 16 : 20}
      />
    </span>
  );
  const play = kind === 'video' && ((src !== undefined && !broken) || frame) && (
    <span className="md-thumb-play" aria-hidden="true">
      <Icon name="play" size={small ? 12 : 14} />
    </span>
  );
  if (open === null) {
    return (
      <span
        className="md-thumb"
        data-size={size}
        data-kind={kind}
        role="img"
        aria-label={name}
        title={name}
      >
        {picture}
        {play}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="md-thumb"
      data-size={size}
      data-kind={kind}
      aria-label={s.open(name)}
      title={name}
      onClick={() => open({ path, name, kind, stored })}
    >
      {picture}
      {play}
    </button>
  );
});
