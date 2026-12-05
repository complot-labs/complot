import { memo, useMemo } from 'react';
import type { MediaRef } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import type { WorkNode } from '../model';
import { STRIP_MAX, splitMade, stepMedia, stripOf } from './derive';
import { FileCard } from './FileCard';
import { mediaStrings } from './strings';
import { MediaThumb } from './Thumb';
import { useOpenInViewer } from './viewer-context';

/**
 * What a group of steps saw, without opening it: one row of up to four
 * thumbnails and how many more. It fills in as pictures arrive while the
 * turn runs.
 */
export const GroupMedia = memo(function GroupMedia({
  nodes,
}: {
  readonly nodes: readonly WorkNode[];
}) {
  const s = useStrings(mediaStrings);
  const view = useOpenInViewer();
  const media = useMemo(() => stepMedia(nodes), [nodes]);
  if (media.length === 0) return null;
  const { shown, more } = stripOf(media);
  const first = media[STRIP_MAX];
  return (
    <div className="md-strip">
      {shown.map((ref) => (
        <MediaThumb
          key={ref.path}
          path={ref.path}
          name={ref.name}
          kind={ref.kind}
          stored={ref.stored === true}
          size="strip"
        />
      ))}
      {more > 0 &&
        (view !== null && first !== undefined ? (
          <button
            type="button"
            className="md-more"
            aria-label={s.moreLabel(more)}
            onClick={() =>
              view({
                path: first.path,
                name: first.name,
                kind: first.kind,
                stored: first.stored === true,
              })
            }
          >
            {s.more(more)}
          </button>
        ) : (
          <span className="md-more" role="img" aria-label={s.moreLabel(more)}>
            {s.more(more)}
          </span>
        ))}
    </div>
  );
});

/** Everything one opened step saw or wrote: its pictures larger, its other files as cards. */
export const CallMedia = memo(function CallMedia({
  media,
}: {
  readonly media: readonly MediaRef[];
}) {
  const { pictures, files } = useMemo(() => {
    const drawn = media.filter((ref) => ref.kind === 'image' || ref.kind === 'video');
    return { pictures: drawn, files: media.filter((ref) => !drawn.includes(ref)) };
  }, [media]);
  if (media.length === 0) return null;
  return (
    <div className="md-call">
      {pictures.length > 0 && (
        <div className="md-row">
          {pictures.map((ref) => (
            <MediaThumb
              key={ref.path}
              path={ref.path}
              name={ref.name}
              kind={ref.kind}
              stored={ref.stored === true}
              size="step"
            />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="md-cards">
          {files.map((ref) => (
            <FileCard
              key={ref.path}
              path={ref.path}
              name={ref.name}
              bytes={ref.bytes}
              kind={ref.kind}
            />
          ))}
        </div>
      )}
    </div>
  );
});

/** What a turn made, under its answer: pictures as thumbnails, everything else as cards. */
export const TurnMedia = memo(function TurnMedia({
  media,
}: {
  readonly media: readonly MediaRef[];
}) {
  const { pictures, files } = useMemo(() => splitMade(media), [media]);
  if (media.length === 0) return null;
  return (
    <div className="md-turn">
      {pictures.length > 0 && (
        <div className="md-row">
          {pictures.map((ref) => (
            <MediaThumb
              key={ref.path}
              path={ref.path}
              name={ref.name}
              kind={ref.kind}
              stored={ref.stored === true}
              size="answer"
            />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="md-cards">
          {files.map((ref) => (
            <FileCard
              key={ref.path}
              path={ref.path}
              name={ref.name}
              bytes={ref.bytes}
              kind={ref.kind}
            />
          ))}
        </div>
      )}
    </div>
  );
});
