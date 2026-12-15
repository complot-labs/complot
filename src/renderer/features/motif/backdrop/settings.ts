import { useSetting } from '../../../lib/settings';
import type { BackdropProps } from './Backdrop';

type Look = Required<Pick<BackdropProps, 'on' | 'intensity' | 'dotSize' | 'color' | 'interactive'>>;

/** The background as the person set it in Appearance. */
export function useBackdropLook(): Look {
  const on = useSetting('appearance.backdrop');
  const interactive = useSetting('appearance.backdropInteractive');
  const intensity = useSetting('appearance.backdropIntensity');
  const dotSize = useSetting('appearance.backdropDotSize');
  const color = useSetting('appearance.backdropColor');
  return { on, interactive, intensity, dotSize, color };
}

/**
 * The background of the empty thread, ready to spread on `<Backdrop>`:
 * `<Backdrop {...useBackdropSettings()} clearZones={…} />`. In the translucent
 * window the shell draws it behind everything, and the thread only tells it
 * where it is.
 */
export function useBackdropSettings(): Look & Required<Pick<BackdropProps, 'shared'>> {
  const look = useBackdropLook();
  const shared = useSetting('appearance.material') === 'translucent';
  return { ...look, shared };
}
