import { useEffect, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { useThread } from './context';
import { threadStrings } from './strings';

export interface ImageViewerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** A URL the page may load. */
  readonly src: string;
  /** The file's name: the viewer's title. */
  readonly name: string;
}

/** A picture, large, over the thread. Escape or a press outside closes it. */
export function ImageViewer({ open, onOpenChange, src, name }: ImageViewerProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={name} size="lg">
      <div className="th-viewer">
        <img src={src} alt={name} />
      </div>
    </Dialog>
  );
}

/** A local picture is loaded through the caller; `data:` and `blob:` load as they are. */
export function useImageSrc(path: string): string | undefined {
  const { actions } = useThread();
  const [loaded, setLoaded] = useState<{ path: string; src: string | undefined } | null>(null);
  const own = /^(?:data:image\/|blob:)/i.test(path);
  const remote = /^https?:\/\//i.test(path);
  const answer = own || remote ? undefined : actions.imageSrc?.(path);
  // The caller may need a moment to read the file: the chip shows until it has.
  const pending = answer instanceof Promise ? answer : null;
  useEffect(() => {
    if (pending === null) return;
    let live = true;
    const settle = (src: string | undefined): void => {
      if (live) setLoaded({ path, src });
    };
    pending.then(settle, () => settle(undefined));
    return () => {
      live = false;
    };
  }, [pending, path]);
  if (own) return path;
  if (remote || answer === undefined) return undefined;
  if (typeof answer === 'string') return answer;
  return loaded?.path === path ? loaded.src : undefined;
}

export interface ProseImageProps {
  readonly src: string;
  readonly alt: string;
}

/**
 * A picture in an answer. The page loads only what the caller resolves for
 * it; anything else (a remote address, a file that is gone) is named instead
 * of drawn, and a remote one can be opened in the browser.
 */
export function ProseImage({ src, alt }: ProseImageProps) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const resolved = useImageSrc(src);
  const [failed, setFailed] = useState(false);
  const [viewing, setViewing] = useState(false);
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
  return (
    <>
      <button type="button" className="th-image-button" onClick={() => setViewing(true)}>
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
