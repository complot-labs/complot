import { useCallback, useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { useSetting } from '../../lib/settings';
import {
  type DictationError,
  type DictationNotice,
  type DictationPhase,
  type DictationState,
  dictation,
} from './dictation';

export interface UseDictationOptions {
  /** The finished text of a take: insert it at the caret. */
  readonly onText: (text: string) => void;
  /** Words so far, while the person speaks (streaming models; phrase by phrase otherwise). */
  readonly onPartial?: (text: string) => void;
}

export interface Dictation {
  /** Dictation is on in settings. When `false`, render no dictation control at all. */
  readonly enabled: boolean;
  /** This composer's take: `idle` while another composer dictates. */
  readonly phase: DictationPhase;
  /** This composer owns a take or its error: show the recorder strip. */
  readonly active: boolean;
  /** Latest loudness, 0 … 1. */
  readonly level: number;
  /** Recent loudness, oldest first, one value per 50 ms. */
  readonly levels: readonly number[];
  readonly elapsedMs: number;
  readonly partial: string;
  readonly notice: DictationNotice | null;
  readonly error: DictationError | null;
  start(): void;
  /** Stop and insert. */
  stop(): void;
  /** Stop and throw the take away. */
  cancel(): void;
  toggle(): void;
  /** A press and release of a hold-to-talk control (the mode setting decides). */
  press(): void;
  release(): void;
  /** Sends the kept audio of a failed take again. */
  retry(): void;
  dismiss(): void;
  /** Makes this composer the one the dictation shortcut types into. */
  claim(): void;
}

const NOT_MINE: DictationState = {
  phase: 'idle',
  target: null,
  startedAt: 0,
  stoppedAt: null,
  levels: [],
  partial: '',
  notice: null,
  error: null,
};

/**
 * Dictation for one composer. Mount `<MicButton>` and, while `active`, a
 * `<RecorderStrip>`; insert `onText` at the caret.
 */
export function useDictation(options: UseDictationOptions): Dictation {
  const id = useId();
  const enabled = useSetting('voice.enabled');
  const handlers = useRef(options);
  handlers.current = options;

  useEffect(
    () =>
      dictation.register(id, {
        onText: (text) => handlers.current.onText(text),
        onPartial: (text) => handlers.current.onPartial?.(text),
      }),
    [id],
  );

  const select = useCallback(() => {
    const state = dictation.store.get();
    return state.target === id ? state : NOT_MINE;
  }, [id]);
  const state = useSyncExternalStore(dictation.store.subscribe, select);

  const actions = useMemo(
    () => ({
      start: () => void dictation.start(id),
      stop: () => dictation.stop(),
      cancel: () => {
        if (dictation.state.target === id) dictation.cancel();
      },
      toggle: () => dictation.toggle(id),
      press: () => dictation.press(id),
      release: () => dictation.release(),
      retry: () => void dictation.retry(),
      dismiss: () => dictation.dismiss(),
      claim: () => dictation.claim(id),
    }),
    [id],
  );

  const end = state.stoppedAt ?? Date.now();
  return {
    enabled,
    phase: state.phase,
    active: state.target === id && state.phase !== 'idle',
    level: state.levels.at(-1) ?? 0,
    levels: state.levels,
    elapsedMs: state.startedAt === 0 ? 0 : Math.max(0, end - state.startedAt),
    partial: state.partial,
    notice: state.notice,
    error: state.error,
    ...actions,
  };
}
