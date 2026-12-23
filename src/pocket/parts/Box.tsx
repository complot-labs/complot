import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { WorkingIndicator } from '../../renderer/features/motif/indicator/WorkingIndicator';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import type { Attachment } from '../../shared/sessions';
import { pocketStrings } from '../strings';
import { keepField } from './bits';
import { asAttachments, MOST, type Picture, sendPicture } from './pictures';
import { say } from './toast';

/** What was written and not sent, by whose box it is: a phone lets go of a page when it likes. */
const DRAFTS = 'complot.draft.';
const draftOf = (key: string): string => {
  try {
    return sessionStorage.getItem(DRAFTS + key) ?? '';
  } catch {
    return '';
  }
};
const keepDraft = (key: string, text: string): void => {
  try {
    if (text === '') sessionStorage.removeItem(DRAFTS + key);
    else sessionStorage.setItem(DRAFTS + key, text);
  } catch {
    // It lasts as long as the page.
  }
};

interface BoxProps {
  /** Whose draft it is. */
  readonly draftKey: string;
  readonly hint: string;
  /** What it is sent with (the model, the mode), shown while one writes. */
  readonly chips?: ReactNode;
  readonly pictures?: boolean;
  /** The chips are there from the start (something new, not an answer). */
  readonly wide?: boolean;
  /** A line of a terminal: nothing is corrected or capitalized for the person. */
  readonly plain?: boolean;
  /** Resolves false when it did not go: the words come back to the box. */
  readonly onSend: (text: string, attachments: readonly Attachment[]) => Promise<boolean>;
}

const LINE = 24;
const TALLEST = 148;

/** The box one writes in: a line that grows, pictures from the phone, and Send once there is something to send. */
export function Box({ draftKey, hint, chips, pictures, wide, plain, onSend }: BoxProps) {
  const s = useStrings(pocketStrings);
  const [text, setText] = useState(() => draftOf(draftKey));
  const [shots, setShots] = useState<readonly Picture[]>([]);
  const [near, setNear] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const made = previews.current;
    return () => {
      for (const url of made) URL.revokeObjectURL(url);
    };
  }, []);

  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.style.height = '0';
    element.style.height = `${text === '' ? LINE : Math.min(element.scrollHeight, TALLEST)}px`;
  }, [text]);

  const write = (next: string): void => {
    setText(next);
    keepDraft(draftKey, next);
  };
  const add = (files: FileList | null): void => {
    const room = MOST - shots.length;
    for (const file of [...(files ?? [])].slice(0, room)) {
      const id = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      const change = (how: Partial<Picture>): void =>
        setShots((now) => now.map((shot) => (shot.id === id ? { ...shot, ...how } : shot)));
      setShots((now) => [...now, { id, preview, name: file.name, state: 'sending', path: null }]);
      sendPicture(file).then(
        ({ path, name }) => change({ path, name, state: 'ready' }),
        () => {
          change({ state: 'failed' });
          say(s.pictureFailed, 'error');
        },
      );
    }
    if (picker.current !== null) picker.current.value = '';
  };
  const drop = (shot: Picture): void => {
    URL.revokeObjectURL(shot.preview);
    previews.current.delete(shot.preview);
    setShots((now) => now.filter((one) => one.id !== shot.id));
  };

  const waits = shots.some((shot) => shot.state === 'sending');
  const something = text.trim() !== '' || shots.some((shot) => shot.state === 'ready');
  const send = (): void => {
    if (!something || waits) return;
    const words = text;
    const sent = shots;
    write('');
    setShots([]);
    void onSend(words.trim(), asAttachments(sent)).then((went) => {
      if (went) {
        for (const shot of sent) {
          URL.revokeObjectURL(shot.preview);
          previews.current.delete(shot.preview);
        }
        return;
      }
      // Not sent: what was written comes back, before what was written since.
      setText((now) => {
        const next = now === '' ? words : `${words}\n${now}`;
        keepDraft(draftKey, next);
        return next;
      });
      setShots((now) => [...sent, ...now]);
    });
  };

  return (
    <div className="pk-box" data-near={near ? '' : undefined}>
      {shots.length > 0 && (
        <ul className="pk-shots">
          {shots.map((shot) => (
            <li key={shot.id} data-state={shot.state}>
              <img src={shot.preview} alt={shot.name} />
              {shot.state === 'sending' && <WorkingIndicator size={14} pattern="work" />}
              <button
                type="button"
                aria-label={s.removePicture}
                onPointerDown={keepField}
                onClick={() => drop(shot)}
              >
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pk-line">
        {pictures === true && (
          <>
            <button
              type="button"
              className="pk-round"
              aria-label={s.addPicture}
              onClick={() => picker.current?.click()}
            >
              <Icon name="plus" size={20} />
            </button>
            {/* The phone's own choice between its camera and its library. */}
            <input
              ref={picker}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => add(event.currentTarget.files)}
            />
          </>
        )}
        <textarea
          ref={field}
          rows={1}
          value={text}
          placeholder={hint}
          aria-label={hint}
          enterKeyHint="send"
          {...(plain === true
            ? { autoCapitalize: 'off', autoCorrect: 'off', autoComplete: 'off', spellCheck: false }
            : { autoCapitalize: 'sentences' })}
          onFocus={() => setNear(true)}
          onBlur={() => setNear(false)}
          onChange={(event) => write(event.currentTarget.value)}
          onPaste={(event) => {
            const files = event.clipboardData.files;
            if (pictures !== true || files.length === 0) return;
            event.preventDefault();
            add(files);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send();
          }}
        />
        {(something || waits) && (
          <button
            type="button"
            className="pk-round"
            data-main=""
            aria-label={s.send}
            disabled={waits || !something}
            onPointerDown={keepField}
            onClick={send}
          >
            <Icon name="arrow-up" size={20} />
          </button>
        )}
      </div>
      {/* There all the time: a sheet one of them opened stays when the field is let go. */}
      {chips !== undefined && (
        <div className="pk-chips" data-away={near || wide === true ? undefined : ''}>
          {chips}
        </div>
      )}
    </div>
  );
}
