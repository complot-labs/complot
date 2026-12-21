import { Collapsible } from '@base-ui/react/collapsible';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readChecksMessage } from '../../../shared/checks-message/message';
import { mediaKindOf } from '../../../shared/media';
import type { Attachment } from '../../../shared/sessions';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Chip } from '../../ui/Badge';
import { CopyButton } from '../../ui/CopyButton';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { MiddleTruncate } from '../../ui/Row';
import { ChecksNote } from '../code/checks/ChecksNote';
import { useThread } from './context';
import { formatClock } from './format';
import { type Handoff, handoffOf } from './handoff';
import { thumbPixels } from './media/source';
import { MediaThumb } from './media/Thumb';
import { useOpenInViewer } from './media/viewer-context';
import { Prose } from './Prose';
import { ImageViewer, useImageSrc } from './ProseImage';
import { threadStrings } from './strings';

/** A message taller than this many lines is folded. */
const FOLD_LINES = 12;
/** Shorter than this, a message cannot reach the fold at any width: it is not measured. */
const MEASURE_FROM = 160;

type ImageAttachment = Extract<Attachment, { kind: 'image' }>;
type SelectionAttachment = Extract<Attachment, { kind: 'selection' }>;

function ImageChip({ attachment }: { readonly attachment: ImageAttachment }) {
  const src = useImageSrc(attachment.path, thumbPixels('tile'));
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

/** The quoted lines a card shows; the rest is in the file it opens. */
const QUOTE_SHOWN = 3;

/**
 * Lines the person sent, as a small card: the file and its lines, the first
 * of the lines themselves, and the person's note. Pressed, it opens the file
 * at those lines.
 */
function NoteCard({ attachment }: { readonly attachment: SelectionAttachment }) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const open = actions.onOpenFile;
  const whole = attachment.on === 'file';
  const lines = whole || attachment.text === '' ? [] : attachment.text.split('\n');
  const body = (
    <>
      <span className="th-selection-head">
        <Icon name={whole ? 'file' : 'file-code'} size={14} />
        <MiddleTruncate text={attachment.path} keep={16} />
        {!whole && (
          <span className="th-selection-lines">
            {attachment.on === 'removed'
              ? s.removedLineRange(attachment.startLine, attachment.endLine)
              : s.lineRange(attachment.startLine, attachment.endLine)}
          </span>
        )}
      </span>
      {lines.length > 0 && (
        <span className="th-selection-quote">
          {lines.slice(0, QUOTE_SHOWN).map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one quote never move
            <span key={index}>{line === '' ? ' ' : line}</span>
          ))}
          {lines.length > QUOTE_SHOWN && <span>…</span>}
        </span>
      )}
      {attachment.note !== null && attachment.note.trim() !== '' && (
        <span className="th-selection-note">{attachment.note}</span>
      )}
    </>
  );
  if (open === undefined) {
    return (
      <span className="th-selection" data-note="">
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="th-selection"
      data-note=""
      onClick={() =>
        open({ path: attachment.path, line: whole ? null : attachment.startLine, column: null })
      }
    >
      {body}
    </button>
  );
}

function FileChip({ attachment }: { readonly attachment: Extract<Attachment, { kind: 'file' }> }) {
  const { actions } = useThread();
  const view = useOpenInViewer();
  const open = actions.onOpenFile;
  // A clip the person sent: a frame of it, the size its tile had in the box, played in the thread's viewer.
  if (view !== null && mediaKindOf(attachment.path) === 'video') {
    return <MediaThumb path={attachment.path} name={attachment.name} kind="video" size="tile" />;
  }
  if (open === undefined) return <Chip icon="file">{attachment.name}</Chip>;
  return (
    <Chip icon="file" onClick={() => open({ path: attachment.path, line: null, column: null })}>
      {attachment.name}
    </Chip>
  );
}

/**
 * The app's own brief that carried the conversation over from another tool: one quiet line,
 * "Continued from OpenCode", that opens to the brief read as text, never as raw Markdown.
 */
function HandoffLine({ text, handoff }: { readonly text: string; readonly handoff: Handoff }) {
  const s = useStrings(threadStrings);
  const [open, setOpen] = useState(false);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} className="th-work th-group th-handoff">
      <Collapsible.Trigger className="th-row" data-group="">
        <span className="th-row-lead">
          <Icon name="arrow-left-right" size={14} className="th-glyph" />
          <Icon name="chevron-right" size={12} className="th-chevron" />
        </span>
        <span className="th-row-name">{s.continuedFrom(handoff.from)}</span>
      </Collapsible.Trigger>
      <Collapsible.Panel className="th-panel">
        <div className="th-detail th-handoff-brief">
          <Prose text={text} />
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** What the person attached, above their words: pictures as pictures, lines as cards, files by name. */
export function UserAttachments({ attachments }: { readonly attachments: readonly Attachment[] }) {
  return (
    <div className="th-user-chips">
      {attachments.map((attachment, index) => {
        const key = `${attachment.kind}:${attachment.path}:${index}`;
        if (attachment.kind === 'image') return <ImageChip key={key} attachment={attachment} />;
        if (attachment.kind === 'selection') return <NoteCard key={key} attachment={attachment} />;
        return <FileChip key={key} attachment={attachment} />;
      })}
    </div>
  );
}

export interface UserMessageProps {
  readonly text: string;
  readonly attachments?: readonly Attachment[];
  /** Who wrote it, when it was not the person (an agent that started the thread). */
  readonly from?: string | null;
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
  from = null,
  at,
  onEdit,
  entering = false,
}: UserMessageProps) {
  const s = useStrings(threadStrings);
  const language = useLanguage();
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const handoff = handoffOf(text);
  // The failed checks "Send to agent" handed over: drawn as a card, the text kept for the copy.
  const checks = useMemo(() => readChecksMessage(text), [text]);
  const measured =
    handoff === null &&
    checks === null &&
    (text.length >= MEASURE_FROM || text.split('\n').length > FOLD_LINES);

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

  if (handoff !== null) return <HandoffLine text={text} handoff={handoff} />;
  return (
    <div className="th-user" data-enter={entering ? '' : undefined}>
      {from !== null && <span className="th-user-from">{s.messageFrom(from)}</span>}
      {attachments.length > 0 && <UserAttachments attachments={attachments} />}
      <div className="th-user-line">
        {checks !== null && <ChecksNote checks={checks} />}
        {text !== '' && checks === null && (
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
