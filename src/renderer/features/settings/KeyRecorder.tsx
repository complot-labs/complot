import { type KeyboardEvent, type Ref, useEffect, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { suspendShortcuts } from '../../lib/shortcuts';
import { Keycap, Tooltip } from '../../ui';
import { bindingFromEvent, modifiersOf } from './pages/shortcuts-model';
import { shortcutsPageStrings } from './pages/strings';
import { pushEscapeLayer } from './runtime';

export interface KeyRecorderProps {
  /** The keys now, as chips; empty shows "None". */
  readonly binding: string;
  /** What the button does, for assistive technology. */
  readonly label: string;
  /** The tooltip while not recording. */
  readonly tip: string;
  /**
   * A chord was pressed. `true` ends the recording (the keys were taken, or a
   * question about them is now on screen); `false` keeps listening, with the
   * reason the caller shows.
   */
  readonly onChord: (binding: string) => boolean;
  /** Backspace or Delete alone: leave it without keys. Without it they are keys like any other. */
  readonly onClear?: () => void;
  readonly onRecording?: (recording: boolean) => void;
  readonly ref?: Ref<HTMLButtonElement>;
}

/**
 * The one key recorder of the app: click, press the keys, and they become a
 * binding. While it listens no shortcut fires, and Escape (or leaving it)
 * only ends the listening. Used by the Shortcuts page and by any other row
 * that takes keys.
 */
export function KeyRecorder({
  binding,
  label,
  tip,
  onChord,
  onClear,
  onRecording,
  ref,
}: KeyRecorderProps) {
  const s = useStrings(shortcutsPageStrings);
  const [recording, setRecording] = useState(false);
  const [held, setHeld] = useState<readonly string[]>([]);

  const begin = (): void => {
    setRecording(true);
    onRecording?.(true);
  };
  const stop = (): void => {
    setRecording(false);
    setHeld([]);
    onRecording?.(false);
  };

  // While recording, no shortcut fires and Escape only ends the recording.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stop` only resets this recorder's state
  useEffect(() => {
    if (!recording) return;
    const resume = suspendShortcuts();
    const pop = pushEscapeLayer(stop);
    return () => {
      resume();
      pop();
    };
  }, [recording]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!recording) return;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    if (plain && event.key === 'Tab') {
      stop();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (plain && event.key === 'Escape') {
      stop();
      return;
    }
    if (plain && onClear !== undefined && (event.key === 'Backspace' || event.key === 'Delete')) {
      onClear();
      stop();
      return;
    }
    const chord = bindingFromEvent(event.nativeEvent);
    if (chord === null) {
      setHeld(modifiersOf(event.nativeEvent));
      return;
    }
    if (onChord(chord)) stop();
  };

  return (
    <Tooltip label={tip} side="top" disabled={recording}>
      <button
        ref={ref}
        type="button"
        className="settings-recorder"
        aria-label={label}
        data-recording={recording ? '' : undefined}
        onClick={() => {
          if (!recording) begin();
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (recording) setHeld(modifiersOf(event.nativeEvent));
        }}
        onBlur={() => {
          if (recording) stop();
        }}
      >
        {recording ? (
          <span className="settings-recorder-text">
            {held.length > 0 ? `${held.join('+')}+…` : s.pressKeys}
          </span>
        ) : binding === '' ? (
          <span className="settings-recorder-text">{s.none}</span>
        ) : (
          <Keycap keys={binding} />
        )}
      </button>
    </Tooltip>
  );
}
