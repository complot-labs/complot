import './voice.css';
import { useEffect, useRef, useState } from 'react';
import { isLocalModel } from '../../../shared/voice';
import { bridge } from '../../lib/bridge';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { getSetting } from '../../lib/settings';
import { Button, cx, IconButton, Spinner } from '../../ui';
import type { DictationErrorCode, DictationNotice } from './dictation';
import { formatElapsed } from './format';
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
 * one action.
 */
export function RecorderStrip({ dictation, className }: RecorderStripProps) {
  const s = useStrings(voiceStrings);
  const { phase, error, notice } = dictation;
  const finishing = phase === 'finishing';

  if (phase === 'error' && error !== null) {
    const action = errorAction(error.code, error.canRetry, dictation, s);
    return (
      <div className={cx('voice-strip', className)} role="status">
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

  const noticeText = noticeLabel(notice, finishing, s);
  return (
    <div className={cx('voice-strip', className)}>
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
    no_model: s.noModel,
    no_language: s.noLanguage,
    language_unsupported: s.languageUnsupported,
    no_key: s.noKey,
    bad_key: s.badKey,
    cloud_limit: s.cloudLimit,
    cloud_failed: s.cloudFailed,
    offline: s.offline,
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
  if (code === 'model_missing') {
    return {
      label: s.download,
      run: () => {
        const model = getSetting('voice.model');
        if (isLocalModel(model)) void host.call('voice.download', { modelId: model });
        dictation.dismiss();
        openVoiceSettings();
      },
    };
  }
  if (
    code === 'no_microphone' ||
    code === 'no_model' ||
    code === 'no_language' ||
    code === 'language_unsupported' ||
    code === 'no_key' ||
    code === 'bad_key'
  ) {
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
