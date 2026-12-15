import { memo, useLayoutEffect, useRef, useState } from 'react';
import { mediaKindOf } from '../../../shared/media';
import type { Attachment } from '../../../shared/sessions';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Chip } from '../../ui/Badge';
import { CopyButton } from '../../ui/CopyButton';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { MiddleTruncate } from '../../ui/Row';
import { useThread } from './context';
import { formatClock } from './format';
import { thumbPixels } from './media/source';
import { MediaThumb } from './media/Thumb';
import { useOpenInViewer } from './media/viewer-context';
import { ImageViewer, useImageSrc } from './ProseImage';
import { threadStrings } from './strings';

/** A message taller than this many lines is folded. */
const FOLD_LINES = 12;
/** Shorter than this, a message cannot reach the fold at any width: it is not measured. */
const MEASURE_FROM = 160;

type ImageAttachment = Extract<Attachment, { kind: 'image' }>;
type SelectionAttachment = Extract<Attachment, { kind: 'selection' }>;

function ImageChip({ attachment }: { readonly attachment: ImageAttachment }) {
  const src = useImageSrc(attachment.path, thumbPixels('strip'));
  const full = useImageSrc(attachment.path);
  const [failed, setFailed] = useState(false);
  const [viewing, setViewing] = useState(false);
  const view = useOpenInViewer();
  if (src === undefined || failed) return <Chip icon="image">{attachment.name}</Chip>;
  return (
    <>
      <button
        type="button"
        className="th-thumb"
        aria-label={attachment.name}
        onClick={() => {
          // In a thread, the thread's viewer, which walks through all its pictures.
          if (view === null) setViewing(true);
          else view({ path: attachment.path, name: attachment.name, kind: 'image', stored: false });
        }}
      >
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      </button>
      {viewing && (
        <ImageViewer
          open={viewing}
          onOpenChange={setViewing}
          src={full ?? src}
          name={attachment.name}
        />
      )}
    </>
  );
}

function SelectionChip({ attachment }: { readonly attachment: SelectionAttachment }) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const open = actions.onOpenFile;
  const body = (
    <>
      <span className="th-selection-head">
        <Icon name="file-code" size={14} />
        <MiddleTruncate text={attachment.path} keep={16} />
        <span>{s.lineRange(attachment.startLine, attachment.endLine)}</span>
      </span>
      {attachment.note !== null && attachment.note.trim() !== '' && (
        <span className="th-selection-note">{attachment.note}</span>
      )}
    </>
  );
  if (open === undefined) return <span className="th-selection">{body}</span>;
  return (
    <button
      type="button"
      className="th-selection"
      onClick={() => open({ path: attachment.path, line: attachment.startLine, column: null })}
    >
      {body}
    </button>
  );
}

function FileChip({ attachment }: { readonly attachment: Extract<Attachment, { kind: 'file' }> }) {
  const { actions } = useThread();
  const view = useOpenInViewer();
  const open = actions.onOpenFile;
  // A clip the person sent: a frame of it, played in the thread's viewer.
  if (view !== null && mediaKindOf(attachment.path) === 'video') {
    return <MediaThumb path={attachment.path} name={attachment.name} kind="video" size="strip" />;
  }
  if (open === undefined) return <Chip icon="file">{attachment.name}</Chip>;
  return (
    <Chip icon="file" onClick={() => open({ path: attachment.path, line: null, column: null })}>
      {attachment.name}
    </Chip>
  );
}

export interface UserMessageProps {
  readonly text: string;
  readonly attachments?: readonly Attachment[];
  /** When it was sent. */
  readonly at: number;
  /** "Edit" in the hover line. Without it the control is not there. */
  readonly onEdit?: () => void;
  /** The message was just sent: it rises into place. */
  readonly entering?: boolean;
}

/**
 * What the person said: right-aligned, on the faintest fill. Attachments sit
 * above the text; the time, copy and edit appear under it on hover.
 */
export const UserMessage = memo(function UserMessage({
  text,
  attachments = [],
  at,
  onEdit,
  entering = false,
}: UserMessageProps) {
  const s = useStrings(threadStrings);
  const language = useLanguage();
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const measured = text.length >= MEASURE_FROM || text.split('\n').length > FOLD_LINES;

  useLayoutEffect(() => {
    const element = body.current;
    if (!measured || element === null) {
      setLong(false);
      return;
    }
    const measure = (): void => {
      const line = Number.parseFloat(getComputedStyle(element).lineHeight);
      if (Number.isFinite(line)) setLong(element.scrollHeight > line * (FOLD_LINES + 1.5));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measured]);

  return (
    <div className="th-user" data-enter={entering ? '' : undefined}>
      {attachments.length > 0 && (
        <div className="th-user-chips">
          {attachments.map((attachment, index) => {
            const key = `${attachment.kind}:${attachment.path}:${index}`;
            if (attachment.kind === 'image') return <ImageChip key={key} attachment={attachment} />;
            if (attachment.kind === 'selection') {
              return <SelectionChip key={key} attachment={attachment} />;
            }
            return <FileChip key={key} attachment={attachment} />;
          })}
        </div>
      )}
      <div className="th-user-line">
        {text !== '' && (
          <div className="th-user-bubble">
            <div ref={body} className="th-user-text" data-clamped={long && !open ? '' : undefined}>
              {text}
            </div>
            {long && (
              <button
                type="button"
                className="th-user-more"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
              >
                {open ? s.showLess : s.showMore}
              </button>
            )}
          </div>
        )}
        <div className="th-user-meta">
          <time dateTime={new Date(at).toISOString()}>{formatClock(at, language)}</time>
          {text !== '' && (
            <CopyButton text={text} label={s.copyMessage} size={24} tooltipSide="bottom" />
          )}
          {onEdit !== undefined && (
            <IconButton label={s.editMessage} icon="pencil" size={24} onClick={onEdit} />
          )}
        </div>
      </div>
    </div>
  );
});
