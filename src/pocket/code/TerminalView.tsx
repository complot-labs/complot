import '@xterm/xterm/css/xterm.css';
import '../../renderer/features/terminal/terminal.css';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { Box } from '../parts/Box';
import { keepField } from '../parts/bits';
import { sayWhy } from '../parts/toast';
import { type PocketStrings, pocketStrings } from '../strings';
import { Emulator, type Shape, type SpecialKey } from './emulator';
import { questionOn, type ScreenQuestion, stepsTo, withControl } from './screen';

interface TerminalViewProps {
  readonly sessionId: string;
  /** The computer says it waits for an answer. */
  readonly asks: boolean;
  /** Its program is a plain shell. */
  readonly shell: boolean;
  readonly name: string;
  /** Its program is over: its last screen, and nothing to write to. */
  readonly over: boolean;
  /** Its cells at their own size, wider than the phone, instead of whole. */
  readonly large: boolean;
  /** Whether there is anything to read larger: whole, it is drawn smaller than its own size. */
  readonly onSmall: (small: boolean) => void;
}

/** Between one key and the next: a program that draws itself reads them one at a time. */
const KEY_MS = 45;
/** The mark has this long to stand on the choice that was pressed. */
const REACH_MS = 1500;
/** How close to its end the view stays there, in lines. */
const NEAR = 1.5;

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const alike = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * A terminal of the computer: its screen to the width of the phone, and what a phone lacks to
 * write in it.
 */
export default function TerminalView({
  sessionId,
  asks,
  shell,
  name,
  over,
  large,
  onSmall,
}: TerminalViewProps) {
  const s = useStrings(pocketStrings);
  const scroller = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const emulator = useRef<Emulator | null>(null);
  const pinned = useRef(true);
  const [shape, setShape] = useState<Shape | null>(null);
  const [wide, setWide] = useState(0);
  const [question, setQuestion] = useState<ScreenQuestion | null>(null);
  const asksNow = useRef(asks);
  asksNow.current = asks;

  useEffect(() => {
    const element = mount.current;
    if (element === null) return;
    let frame = 0;
    // However much a program writes, it is looked at once a picture.
    const look = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = made.shape();
        setShape((now) => (alike(now, next) ? now : next));
        const read = asksNow.current ? questionOn(made.rows()) : null;
        setQuestion((now) => (alike(now, read) ? now : read));
      });
    };
    const made = new Emulator(sessionId, element, look, sayWhy);
    emulator.current = made;
    return () => {
      cancelAnimationFrame(frame);
      emulator.current = null;
      made.dispose();
    };
  }, [sessionId]);

  useEffect(() => {
    const made = emulator.current;
    setQuestion(asks && made !== null ? questionOn(made.rows()) : null);
  }, [asks]);

  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const watch = new ResizeObserver(() => setWide(element.clientWidth));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const fits = shape === null || wide === 0 ? 1 : wide / shape.width;
  const scale = large ? Math.max(1, fits) : Math.min(1, fits);
  const small = fits < 0.98;
  useEffect(() => onSmall(small), [small, onSmall]);
  const line = (shape?.line ?? 0) * scale;
  const above = shape?.above ?? 0;

  // biome-ignore lint/correctness/useExhaustiveDependencies: what it holds, or the size it is read at, changed
  useEffect(() => {
    const element = scroller.current;
    if (element === null || !pinned.current) return;
    element.scrollTop = element.scrollHeight;
    emulator.current?.showFrom(above);
  }, [above, scale, shape, wide]);

  const scrolled = (): void => {
    const element = scroller.current;
    if (element === null || line === 0) return;
    const left = element.scrollHeight - element.clientHeight - element.scrollTop;
    pinned.current = left < line * NEAR;
    const from = pinned.current ? above : Math.min(above, Math.round(element.scrollTop / line));
    emulator.current?.showFrom(from);
  };

  /**
   * The mark is taken to the choice, seen there on the tool's own screen, and only then Enter: a
   * screen that changed meanwhile is never answered blind.
   */
  const choose = async (number: number): Promise<void> => {
    const made = emulator.current;
    if (made === null || question === null) return;
    const label = question.choices.find((choice) => choice.number === number)?.label;
    setQuestion(null);
    for (const step of stepsTo(question, number)) {
      made.press(step);
      await wait(KEY_MS);
    }
    const until = performance.now() + REACH_MS;
    while (performance.now() < until && emulator.current === made) {
      const now = questionOn(made.rows());
      if (now === null) break;
      if (
        now.at === number &&
        now.choices.some((one) => one.number === number && one.label === label)
      ) {
        made.press('enter');
        return;
      }
      await wait(KEY_MS);
    }
    if (emulator.current === made) setQuestion(questionOn(made.rows()));
  };

  const send = async (text: string): Promise<boolean> => {
    const made = emulator.current;
    if (made === null) return false;
    made.type(text);
    // The words have a moment of their own: Enter right behind them is taken for one more line.
    await wait(KEY_MS);
    made.press('enter');
    return true;
  };

  return (
    <>
      <div className="pk-term">
        <div ref={scroller} className="pk-term-scroll" onScroll={scrolled}>
          <div
            className="pk-term-whole"
            style={
              shape === null
                ? undefined
                : { width: shape.width * scale, height: shape.height * scale + above * line }
            }
          >
            <div className="pk-term-screen" style={{ height: (shape?.height ?? 0) * scale }}>
              <div ref={mount} style={{ transform: `scale(${scale})` }} />
            </div>
          </div>
        </div>
      </div>
      {!over && (
        <div className="pk-foot" data-term="">
          {question !== null && (
            <div className="pk-options" data-term="">
              {question.choices.map((choice) => (
                <button
                  type="button"
                  key={choice.number}
                  className="pk-button"
                  onClick={() => void choose(choice.number)}
                >
                  <kbd>{choice.number}</kbd>
                  <span>{choice.label}</span>
                </button>
              ))}
            </div>
          )}
          <Keys emulator={emulator} />
          <Box
            draftKey={`terminal ${sessionId}`}
            hint={shell ? s.runCommand : s.writeTo(name)}
            plain
            onSend={send}
          />
        </div>
      )}
    </>
  );
}

type KeyWord = {
  [K in keyof PocketStrings]: PocketStrings[K] extends string ? K : never;
}[keyof PocketStrings];

const KEYS: readonly {
  readonly key: SpecialKey | '/';
  readonly word: string;
  readonly label: KeyWord | null;
}[] = [
  { key: 'escape', word: 'esc', label: 'keyEscape' },
  { key: 'tab', word: 'tab', label: 'keyTab' },
  { key: 'interrupt', word: 'ctrl C', label: 'keyInterrupt' },
  { key: 'up', word: '↑', label: 'keyUp' },
  { key: 'down', word: '↓', label: 'keyDown' },
  { key: '/', word: '/', label: null },
  { key: 'enter', word: '⏎', label: 'keyEnter' },
  { key: 'left', word: '←', label: 'keyLeft' },
  { key: 'right', word: '→', label: 'keyRight' },
];

const RUBOUT = String.fromCharCode(127);

/**
 * The keys a phone's keyboard lacks and, behind the last one, that keyboard itself, key by key:
 * for a program that answers to letters and not to lines.
 */
function Keys({ emulator }: { readonly emulator: RefObject<Emulator | null> }) {
  const s = useStrings(pocketStrings);
  const field = useRef<HTMLTextAreaElement>(null);
  const [live, setLive] = useState(false);
  const [control, setControl] = useState(false);
  const held = useRef(false);
  held.current = control;

  const letters = (withControlHeld: boolean): void => {
    setControl(withControlHeld);
    field.current?.focus();
  };

  // Every key goes as it is pressed: the field keeps nothing of what is typed in it.
  useEffect(() => {
    const element = field.current;
    if (element === null) return;
    const typed = (event: InputEvent): void => {
      if (event.isComposing) return;
      event.preventDefault();
      const made = emulator.current;
      if (made === null) return;
      if (event.inputType.startsWith('delete')) {
        made.write(RUBOUT);
        return;
      }
      if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') {
        made.press('enter');
        return;
      }
      const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
      if (held.current && text !== '') {
        made.write(withControl(text));
        setControl(false);
      } else made.type(text);
    };
    // A letter made of several keys comes whole at its end.
    const composed = (event: CompositionEvent): void => {
      emulator.current?.type(event.data);
      element.value = ' ';
    };
    element.addEventListener('beforeinput', typed);
    element.addEventListener('compositionend', composed);
    return () => {
      element.removeEventListener('beforeinput', typed);
      element.removeEventListener('compositionend', composed);
    };
  }, [emulator]);

  return (
    <>
      <div className="pk-keys" role="toolbar" aria-label={s.keys}>
        {KEYS.map(({ key, word, label }) => (
          <button
            type="button"
            key={key}
            aria-label={label === null ? undefined : s[label]}
            onPointerDown={keepField}
            onClick={() =>
              key === '/' ? emulator.current?.write('/') : emulator.current?.press(key)
            }
          >
            {word}
          </button>
        ))}
        <button
          type="button"
          aria-label={s.keyControl}
          aria-pressed={control}
          onPointerDown={keepField}
          onClick={() => letters(!control)}
        >
          ctrl
        </button>
        <button
          type="button"
          aria-label={s.keys}
          aria-pressed={live}
          onPointerDown={keepField}
          onClick={() => (live ? field.current?.blur() : letters(false))}
        >
          <Icon name="keyboard" size={16} />
        </button>
      </div>
      {/* A space in it: a phone's keyboard deletes only where there is something to delete. Beside the
          row and not in it: a field that takes the caret brings its row back to where it stands. */}
      <textarea
        ref={field}
        className="pk-raw"
        defaultValue=" "
        aria-label={s.keys}
        tabIndex={-1}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        onFocus={() => setLive(true)}
        onBlur={() => {
          setLive(false);
          setControl(false);
        }}
      />
    </>
  );
}
