import './voice.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { bridge } from '../../lib/bridge';
import { useStrings } from '../../lib/i18n';
import { Button, cx, IconButton, Spinner } from '../../ui';
import { editorIn } from '../composer';
import type { DictationErrorCode, DictationNotice, LiveWriter } from './dictation';
import { formatElapsed, percentOf } from './format';
import { openVoiceSettings } from './open-settings';
import { voiceStrings } from './strings';
import type { Dictation } from './useDictation';

export interface RecorderStripProps {
  readonly dictation: Dictation;
  readonly className?: string;
}

/** One bar is 2 px wide with a 2 px gap. */
const BAR_STEP = 4;

/**
 * What the composer shows while it dictates, in place of its right-hand
 * controls: cancel, the level of the last seconds (newest on the right), the
 * time, and stop. A problem takes the level's place as one line with at most
 * one action. The first take fetches the model: its progress is the line.
 * While the strip is up, the composer's editor around it shows the words
 * being heard.
 */
export function RecorderStrip({ dictation, className }: RecorderStripProps) {
  const s = useStrings(voiceStrings);
  const { phase, error, notice } = dictation;
  const finishing = phase === 'finishing';
  const strip = useRef<HTMLDivElement>(null);
  const { attachLive } = dictation;

  useLayoutEffect(() => {
    const element = strip.current;
    const writer = element === null ? null : liveWriterNear(element);
    return writer === null ? undefined : attachLive(writer);
  }, [attachLive]);

  if (phase === 'error' && error !== null) {
    const action = errorAction(error.code, error.canRetry, dictation, s);
    return (
      <div ref={strip} className={cx('voice-strip', className)} role="status">
        <IconButton
          label={s.dismiss}
          icon="x"
          size={28}
          tooltipSide="top"
          onClick={dictation.dismiss}
        />
        <span className="voice-strip-line text-bad" title={error.detail}>
          {errorText(error.code, s)}
        </span>
        {action !== null && (
          <Button size={28} onClick={action.run}>
            {action.label}
          </Button>
        )}
      </div>
    );
  }

  if (phase === 'fetching') {
    const { fetch } = dictation;
    const percent = fetch === null ? 0 : percentOf(fetch.received, fetch.total);
    return (
      <div ref={strip} className={cx('voice-strip', className)}>
        <IconButton
          label={s.cancel}
          icon="x"
          size={28}
          tooltipSide="top"
          onClick={dictation.cancel}
        />
        <span className="voice-strip-line text-ink-2" role="status">
          {s.fetching}
        </span>
        <span className="voice-fetch">
          <progress
            className="voice-fetch-bar"
            max={100}
            value={percent}
            aria-label={s.fetchProgress}
          />
          <span className="voice-strip-time">{percent} %</span>
        </span>
      </div>
    );
  }

  const noticeText = noticeLabel(notice, finishing, s);
  return (
    <div ref={strip} className={cx('voice-strip', className)}>
      <IconButton
        label={s.cancel}
        icon="x"
        size={28}
        tooltipSide="top"
        onClick={dictation.cancel}
      />
      {noticeText === null ? (
        <LevelBars levels={dictation.levels} label={s.level} />
      ) : (
        <span className="voice-strip-line text-ink-2" role="status">
          {noticeText}
        </span>
      )}
      <span className="voice-strip-time" role="timer" aria-label={s.elapsed}>
        {formatElapsed(dictation.elapsedMs)}
      </span>
      {finishing ? (
        <span className="voice-strip-busy" role="status" aria-label={s.finishing}>
          <Spinner />
        </span>
      ) : (
        <IconButton
          label={s.stopDictating}
          icon="square"
          size={28}
          variant="primary"
          shortcut="voice.dictate"
          tooltipSide="top"
          onClick={dictation.stop}
        />
      )}
    </div>
  );
}

function LevelBars({
  levels,
  label,
}: {
  readonly levels: readonly number[];
  readonly label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(32);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      setCount(Math.max(1, Math.floor((width + 2) / BAR_STEP)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const shown = levels.slice(-count);
  const level = Math.round((levels.at(-1) ?? 0) * 100);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the native meter cannot draw a moving history of bars
    <div
      ref={box}
      className="voice-bars"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={level}
    >
      {shown.map((value, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: bars are positions in a moving window
          key={index}
          className="voice-bar"
          style={{ height: `${Math.max(8, Math.round(Math.sqrt(value) * 100))}%` }}
        />
      ))}
    </div>
  );
}

type Strings = (typeof voiceStrings)['en'];

function noticeLabel(
  notice: DictationNotice | null,
  finishing: boolean,
  s: Strings,
): string | null {
  if (finishing) return notice === 'loading' ? s.loadingModel : s.finishing;
  switch (notice) {
    case 'silence':
      return s.silence;
    case 'too_loud':
      return s.tooLoud;
    case 'mic_changed':
      return s.micChanged;
    default:
      return null;
  }
}

export function errorText(code: DictationErrorCode, s: Strings): string {
  const texts: Record<DictationErrorCode, string> = {
    no_microphone: s.noMicrophone,
    mic_blocked: s.micBlocked,
    engine_stopped: s.engineStopped,
    model_missing: s.modelMissing,
    fetch_failed: s.fetchFailed,
    failed: s.failed,
  };
  return texts[code];
}

function errorAction(
  code: DictationErrorCode,
  canRetry: boolean,
  dictation: Dictation,
  s: Strings,
): { label: string; run: () => void } | null {
  if (code === 'mic_blocked')
    return { label: s.openPrivacy, run: () => bridge.voice.open('privacy') };
  if (canRetry) return { label: s.retry, run: dictation.retry };
  // The model comes again with the next take.
  if (code === 'model_missing' || code === 'fetch_failed') {
    return { label: s.retry, run: dictation.start };
  }
  if (code === 'no_microphone') {
    return {
      label: s.chooseInSettings,
      run: () => {
        dictation.dismiss();
        openVoiceSettings();
      },
    };
  }
  return null;
}

/** The editor of the composer this strip sits in: the nearest one around it. */
function liveWriterNear(strip: HTMLElement): LiveWriter | null {
  for (let at = strip.parentElement; at !== null; at = at.parentElement) {
    const root = at.querySelector('.composer-editor');
    if (root === null) continue;
    const core = editorIn(root);
    if (core === null) return null;
    return {
      show: (words) => core.showLive(words),
      commit: (text) => core.commitLive(text),
      drop: () => core.dropLive(),
    };
  }
  return null;
}
