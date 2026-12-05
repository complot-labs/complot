import type { PointerEvent } from 'react';
import { useStrings } from '../../lib/i18n';
import { IconButton } from '../../ui';
import { voiceStrings } from './strings';
import type { Dictation } from './useDictation';

export interface MicButtonProps {
  readonly dictation: Dictation;
  readonly size?: 24 | 28 | 32;
  readonly tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  readonly className?: string;
}

/**
 * The composer's microphone. Hold it to talk, or tap it to start and tap the
 * strip's stop to finish (the mode setting decides). Absent when dictation is
 * off: a control that does not apply does not exist.
 */
export function MicButton({
  dictation,
  size = 28,
  tooltipSide = 'top',
  className,
}: MicButtonProps) {
  const s = useStrings(voiceStrings);
  if (!dictation.enabled) return null;
  const live = dictation.phase === 'starting' || dictation.phase === 'recording';

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    dictation.claim();
    dictation.press();
    // The recorder strip takes this button's place at once: the release is
    // watched on the window, not on a button that is gone.
    const pointer = event.pointerId;
    const onUp = (up: globalThis.PointerEvent): void => {
      if (up.pointerId !== pointer) return;
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      dictation.release();
    };
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
  };

  return (
    <IconButton
      label={s.dictate}
      icon="mic"
      size={size}
      shortcut="voice.dictate"
      tooltipSide={tooltipSide}
      pressed={live}
      className={className}
      onPointerDown={onPointerDown}
      onClick={(event) => {
        // Pointer presses are handled above; this is Enter or Space.
        if (event.detail !== 0) return;
        dictation.claim();
        dictation.toggle();
      }}
    />
  );
}
