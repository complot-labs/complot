import { memo, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { useImageSrc } from './source';
import { mediaStrings } from './strings';
import { useOpenInViewer } from './viewer-context';

export interface MediaClipProps {
  readonly path: string;
  readonly name: string;
  /** It arrived as bytes and lives in the app's store, which may have let it go. */
  readonly stored?: boolean;
  /** `inline`: beside other files a step or a turn made. `prose`: where an answer draws it. */
  readonly size: 'inline' | 'prose';
}

/**
 * A clip a step or a turn made, playable where it happened: a player in a
 * fixed 16:9 box (the page never moves when it loads), read from the file in
 * ranges through the media scheme and only as far as its first frame until
 * it is played. A button opens it in the viewer, beside the thread's
 * pictures, with save, show in folder and copy.
 */
export const MediaClip = memo(function MediaClip({
  path,
  name,
  stored = false,
  size,
}: MediaClipProps) {
  const s = useStrings(mediaStrings);
  const src = useImageSrc(path);
  const [failed, setFailed] = useState<string | null>(null);
  const open = useOpenInViewer();

  if (src === undefined || failed === src) {
    const why = stored ? s.notKept : s.notFound;
    return (
      <span
        className="md-clip"
        data-size={size}
        data-missing=""
        role="img"
        aria-label={`${name}: ${why}`}
        title={`${name} · ${why}`}
      >
        <Icon name="video" size={16} />
        <span className="md-thumb-note">{why}</span>
      </span>
    );
  }
  return (
    <span className="md-clip" data-size={size} title={name}>
      {/* biome-ignore lint/a11y/useMediaCaption: a clip a tool made has no captions to offer */}
      <video
        src={src}
        controls
        preload="metadata"
        playsInline
        aria-label={name}
        onError={() => setFailed(src)}
      />
      {open !== null && (
        <IconButton
          className="md-clip-open"
          label={s.open(name)}
          icon="maximize"
          size={24}
          onClick={() => open({ path, name, kind: 'video', stored })}
        />
      )}
    </span>
  );
});
