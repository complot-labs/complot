import { useState } from 'react';
import { mediaKindOf, nameOf } from '../../../shared/media';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { useThread } from './context';
import { MediaClip } from './media/Clip';
import { localTarget } from './media/derive';
import { useImageSrc } from './media/source';
import { MediaViewer } from './media/Viewer';
import { useOpenInViewer } from './media/viewer-context';
import { threadStrings } from './strings';

export { useImageSrc } from './media/source';

export interface ImageViewerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** A URL the page may load. */
  readonly src: string;
  /** The file's name: the viewer's title. */
  readonly name: string;
}

/**
 * A picture, large, over the thread: the thread's one viewer, shown with this
 * picture alone. Escape or a press outside closes it.
 */
export function ImageViewer({ open, onOpenChange, src, name }: ImageViewerProps) {
  if (!open) return null;
  return (
    <MediaViewer
      entries={[{ path: src, name, kind: 'image', stored: false, src }]}
      current={src}
      onCurrent={() => undefined}
      onClose={() => onOpenChange(false)}
    />
  );
}

export interface ProseImageProps {
  readonly src: string;
  readonly alt: string;
}

/**
 * A picture in an answer. The page loads only what the caller resolves for
 * it; anything else (a remote address, a file that is gone) is named instead
 * of drawn, and a remote one can be opened in the browser. A local path is
 * read as written: the markdown parser hands it over percent-encoded.
 */
export function ProseImage({ src, alt }: ProseImageProps) {
  // An answer that draws a clip as an image (`![clip](out/clip.mp4)`) gets a player.
  const path = localTarget(src);
  if (path !== null && mediaKindOf(path) === 'video') {
    return <MediaClip path={path} name={alt.trim() === '' ? nameOf(path) : alt} size="prose" />;
  }
  return <ProsePicture src={src} alt={alt} />;
}

function ProsePicture({ src, alt }: ProseImageProps) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const path = localTarget(src) ?? src;
  const resolved = useImageSrc(path);
  const [failed, setFailed] = useState(false);
  const [viewing, setViewing] = useState(false);
  const view = useOpenInViewer();
  const label = alt.trim() === '' ? s.imageUnavailable : alt;

  if (resolved === undefined || failed) {
    const remote = /^https?:\/\//i.test(src) && actions.onOpenLink !== undefined;
    return (
      <span className="th-image-missing">
        <Icon name="image" size={14} />
        {remote ? (
          <a
            href={src}
            onClick={(event) => {
              event.preventDefault();
              actions.onOpenLink?.(src);
            }}
          >
            {label}
          </a>
        ) : (
          <span>{label}</span>
        )}
      </span>
    );
  }
  const own = /^(?:data:image\/|blob:)/i.test(path);
  return (
    <>
      <button
        type="button"
        className="th-image-button"
        onClick={() => {
          if (view !== null && !own)
            view({ path, name: nameOf(path), kind: 'image', stored: false });
          else setViewing(true);
        }}
      >
        <img
          src={resolved}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </button>
      {viewing && (
        <ImageViewer open={viewing} onOpenChange={setViewing} src={resolved} name={label} />
      )}
    </>
  );
}
