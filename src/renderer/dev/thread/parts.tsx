/**
 * What the thread gallery pages share: a stage of a chosen width, a stand-in
 * composer, and callbacks that show what they were called with.
 */
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import type { NoticeAction, RequestAnswer } from '../../../shared/sessions';
import type { FileRef, NoticeChoice, ThreadActions } from '../../features/thread';
import { Button } from '../../ui/Button';
import { IconButton } from '../../ui/IconButton';
import { Textarea } from '../../ui/Textarea';
import { CWD } from './fixtures';

export const WIDTHS = ['360', '560', '900', '1400', 'full'] as const;
export type StageWidth = (typeof WIDTHS)[number];

const WIDTH_KEY = 'dev.thread.width';

/** The stage width, kept for the session so every thread page opens at the same one. */
export function useStageWidth(): readonly [StageWidth, (width: StageWidth) => void] {
  const [width, setWidth] = useState<StageWidth>(() => {
    const saved = sessionStorage.getItem(WIDTH_KEY);
    return (WIDTHS as readonly string[]).includes(saved ?? '') ? (saved as StageWidth) : 'full';
  });
  const set = useCallback((next: StageWidth) => {
    sessionStorage.setItem(WIDTH_KEY, next);
    setWidth(next);
  }, []);
  return [width, set];
}

export function WidthControl({
  value,
  onChange,
}: {
  readonly value: StageWidth;
  readonly onChange: (width: StageWidth) => void;
}) {
  return (
    <fieldset className="flex flex-none items-center gap-2" aria-label="Stage width">
      {WIDTHS.map((width) => (
        <Button
          key={width}
          size={24}
          aria-pressed={value === width}
          data-width={width}
          onClick={() => onChange(width)}
        >
          {width === 'full' ? 'Full' : width}
        </Button>
      ))}
    </fieldset>
  );
}

/** The bar over a thread page: its name, the width control, and the page's own switches. */
export function Bar({
  title,
  width,
  onWidth,
  children,
  note,
}: {
  readonly title: string;
  readonly width: StageWidth;
  readonly onWidth: (width: StageWidth) => void;
  readonly children?: ReactNode;
  /** The last callback that fired. */
  readonly note?: string;
}) {
  return (
    <header className="flex flex-none flex-wrap items-center gap-x-16 gap-y-8 hairline-b px-24 py-8 @max-compact:px-16">
      <h1 className="flex-none text-ui font-medium text-ink">{title}</h1>
      <WidthControl value={width} onChange={onWidth} />
      {children}
      {note !== undefined && note !== '' && (
        <output className="min-w-0 flex-1 truncate text-end font-code text-micro text-ink-3">
          {note}
        </output>
      )}
    </header>
  );
}

/** A frame of the chosen width, on the card surface, with a hairline so its edges show. */
export function Stage({
  width,
  fill = false,
  children,
}: {
  readonly width: StageWidth;
  /** Takes the height that is left (for a page that is one thread). */
  readonly fill?: boolean;
  readonly children: ReactNode;
}) {
  const frame = width === 'full' ? undefined : { width: `min(100%, ${width}px)` };
  return (
    <div
      className={
        fill
          ? 'flex min-h-0 flex-1 justify-center overflow-hidden'
          : 'flex justify-center px-24 py-24 @max-compact:px-0'
      }
    >
      <div
        className={
          width === 'full'
            ? 'flex min-h-0 w-full min-w-0 flex-col'
            : fill
              ? 'flex min-h-0 min-w-0 flex-col hairline-l hairline-r'
              : 'flex min-h-0 min-w-0 flex-col hairline'
        }
        style={frame}
        data-stage={width}
      >
        {children}
      </div>
    </div>
  );
}

/** A stand-in for the composer (it belongs to another part of the app): a box that sends on Enter. */
export function MockComposer({
  onSend,
  placeholder = 'Ask for a change, or describe a bug',
}: {
  readonly onSend: (text: string) => void;
  readonly placeholder?: string;
}) {
  const [text, setText] = useState('');
  const send = (): void => {
    const value = text.trim();
    if (value === '') return;
    setText('');
    onSend(value);
  };
  return (
    <div className="flex items-end gap-4 smooth-2xl bg-inset p-6 hairline" data-composer="">
      <Textarea
        className="min-w-0 flex-1 bg-transparent shadow-none"
        value={text}
        placeholder={placeholder}
        aria-label="Message"
        maxHeight="30vh"
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
      <IconButton
        label="Send"
        icon="arrow-up"
        size={28}
        variant="primary"
        tooltipSide="top"
        disabled={text.trim() === ''}
        onClick={send}
      />
    </div>
  );
}

let picture: string | undefined;

/** A small drawn "screenshot" in the theme's own colors, for image attachments. */
function drawPicture(): string | undefined {
  if (picture !== undefined) return picture;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 300;
  const context = canvas.getContext('2d');
  if (context === null) return undefined;
  const probe = document.createElement('span');
  document.body.append(probe);
  const color = (token: string): string => {
    probe.style.color = `var(${token})`;
    return getComputedStyle(probe).color;
  };
  context.fillStyle = color('--bg-window');
  context.fillRect(0, 0, 480, 300);
  context.fillStyle = color('--bg-surface');
  context.fillRect(24, 24, 432, 252);
  context.fillStyle = color('--text');
  context.font = '600 28px system-ui';
  context.fillText('Hello, undefined!', 56, 110);
  context.fillStyle = color('--text-3');
  context.fillRect(56, 140, 240, 8);
  context.fillRect(56, 164, 180, 8);
  context.fillStyle = color('--accent');
  context.fillRect(56, 204, 96, 32);
  probe.remove();
  picture = canvas.toDataURL('image/png');
  return picture;
}

const fileText = (file: FileRef): string =>
  `${file.path}${file.line === null ? '' : `:${file.line}`}${file.column === null ? '' : `:${file.column}`}`;

/** Every callback of the thread, wired to a line of text that says what was called. */
export function useActionLog(extra?: {
  readonly onAnswer?: (requestId: string, answer: RequestAnswer) => void;
  readonly choices?: (code: string) => readonly NoticeChoice[];
}): {
  readonly actions: ThreadActions;
  readonly last: string;
  readonly say: (text: string) => void;
} {
  const [last, setLast] = useState('');
  const onAnswer = extra?.onAnswer;
  const choices = extra?.choices;
  const actions = useMemo<ThreadActions>(
    () => ({
      onOpenLink: (url) => setLast(`onOpenLink ${url}`),
      onOpenFile: (file) => setLast(`onOpenFile ${fileText(file)}`),
      onOpenChanges: (turnId) => setLast(`onOpenChanges ${turnId}`),
      onOpenEdit: (itemId, path) => setLast(`onOpenEdit ${itemId} ${path}`),
      onAnswer: (requestId, answer) => {
        // A typed answer may be a secret: the log names the request, never what was typed.
        setLast(`onAnswer ${requestId} ${answer.choiceId ?? 'answered'}`);
        onAnswer?.(requestId, answer);
      },
      onRetry: (turnId) => setLast(`onRetry ${turnId}`),
      onFork: (turnId) => setLast(`onFork ${turnId}`),
      onEditMessage: (itemId) => setLast(`onEditMessage ${itemId}`),
      onNoticeAction: (itemId, action: NoticeAction) =>
        setLast(`onNoticeAction ${itemId} ${action.command}`),
      noticeChoices: (item) => choices?.(item.notice.code) ?? [],
      loadOutput: (itemId) =>
        new Promise((resolve) => {
          setLast(`loadOutput ${itemId}`);
          setTimeout(() => resolve(null), 300);
        }),
      imageSrc: (path) => (path.startsWith(CWD) ? drawPicture() : undefined),
    }),
    [onAnswer, choices],
  );
  return { actions, last, say: setLast };
}
