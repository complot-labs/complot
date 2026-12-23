/** The phone's keyboard for a field of the page: what is typed goes there as it is typed. */
import {
  type InputHTMLAttributes,
  type KeyboardEvent,
  type Ref,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { agentsStrings } from '../../renderer/features/agents/strings';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import type { PocketField, PocketKey } from '../../shared/pocket';
import { keepField } from '../parts/bits';
import { isApple } from '../road/home';
import { pocketStrings } from '../strings';
import { changeOf, type Typed } from './typing';

export interface Fields {
  /** In the very press: only there an iPhone lets a field have its keyboard. */
  readonly ready: () => void;
  /** What was pressed is written in with this; null: with nothing. */
  readonly answer: (field: PocketField | null) => void;
  readonly away: () => void;
}

interface KeyboardProps {
  readonly ref: Ref<Fields>;
  readonly label: string;
  readonly onType: (typed: Typed) => void;
  readonly onKey: (key: PocketKey) => void;
}

/** A keyboard takes away only where there is something to take away. */
const BEFORE = ' ';
/** By then the keyboard that was asked for is up. */
const UP_MS = 700;

const NAMED: Readonly<Record<string, PocketKey>> = {
  Enter: 'enter',
  Tab: 'tab',
  Escape: 'escape',
  Delete: 'delete',
  ArrowLeft: 'arrowleft',
  ArrowRight: 'arrowright',
  ArrowUp: 'arrowup',
  ArrowDown: 'arrowdown',
};
const ROW: readonly (readonly [
  key: PocketKey,
  word: string,
  label: 'keyTab' | 'keyEscape' | 'keyUp' | 'keyDown' | 'keyLeft' | 'keyRight',
])[] = [
  ['tab', 'tab', 'keyTab'],
  ['escape', 'esc', 'keyEscape'],
  ['arrowup', '↑', 'keyUp'],
  ['arrowdown', '↓', 'keyDown'],
  ['arrowleft', '←', 'keyLeft'],
  ['arrowright', '→', 'keyRight'],
];

type Mode = NonNullable<InputHTMLAttributes<HTMLInputElement>['inputMode']>;

export function Keyboard({ ref, label, onType, onKey }: KeyboardProps) {
  const s = useStrings(pocketStrings);
  const a = useStrings(agentsStrings);
  const plain = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const before = useRef(BEFORE);
  const mode = useRef<Mode>('text');
  const [live, setLive] = useState(false);
  /** Written in, and the phone did not bring its keyboard by itself: its button says so. */
  const [calls, setCalls] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const has = (): HTMLInputElement | null =>
    document.activeElement === plain.current
      ? plain.current
      : document.activeElement === secret.current
        ? secret.current
        : null;
  const away = (): void => {
    clearTimeout(timer.current);
    setCalls(false);
    has()?.blur();
  };
  const write = (field: HTMLInputElement | null): void => {
    if (field === null) return;
    field.value = BEFORE;
    before.current = BEFORE;
    field.inputMode = mode.current;
    field.focus({ preventScroll: true });
    setLive(true);
  };
  useImperativeHandle(ref, () => ({
    ready: () => {
      const field = plain.current;
      if (!isApple || field === null || has() !== null) return;
      // It has the caret from here on and no keyboard yet: a press on a link brings none.
      field.inputMode = 'none';
      field.focus({ preventScroll: true });
    },
    answer: (field) => {
      if (field?.kind !== 'text') {
        away();
        return;
      }
      mode.current = field.keyboard;
      if (plain.current !== null) {
        plain.current.autocapitalize = field.keyboard === 'text' ? 'sentences' : 'off';
      }
      write(field.secret ? secret.current : plain.current);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setCalls(has() !== null && !document.documentElement.hasAttribute('data-keys'));
      }, UP_MS);
    },
    away,
  }));

  const onInput = (field: HTMLInputElement): void => {
    onType(changeOf(before.current, field.value));
    if (field.value === '') field.value = BEFORE;
    before.current = field.value;
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return;
    const key = NAMED[event.key];
    if (key === undefined) return;
    event.preventDefault();
    onKey(key);
  };
  const shared = {
    className: 'pk-raw',
    defaultValue: BEFORE,
    'aria-label': label,
    tabIndex: -1,
    autoCorrect: 'off',
    autoComplete: 'off',
    spellCheck: false,
    onKeyDown,
    onBlur: () => {
      setLive(false);
      setCalls(false);
    },
  } as const;
  return (
    <>
      <div className="pk-web-hand" data-live={live ? '' : undefined}>
        {live ? (
          <div className="pk-web-keys" role="toolbar" aria-label={label}>
            {ROW.map(([key, word, name]) => (
              <button
                type="button"
                key={key}
                aria-label={s[name]}
                onPointerDown={keepField}
                onClick={() => onKey(key)}
              >
                {word}
              </button>
            ))}
          </div>
        ) : (
          <p>{a.youAreInControl}</p>
        )}
        <button
          type="button"
          className="pk-web-go"
          aria-label={label}
          aria-pressed={live && !calls}
          data-calls={calls ? '' : undefined}
          onPointerDown={keepField}
          onClick={() => {
            if (live && !calls) return away();
            setCalls(false);
            has()?.blur();
            write(plain.current);
          }}
        >
          <Icon name="keyboard" size={20} />
        </button>
      </div>
      <input ref={plain} {...shared} onInput={(event) => onInput(event.currentTarget)} />
      <input
        ref={secret}
        {...shared}
        type="password"
        onInput={(event) => onInput(event.currentTarget)}
      />
    </>
  );
}
