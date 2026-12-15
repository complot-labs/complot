import { useSetting } from '../../../lib/settings';
import type { BackdropProps } from './Backdrop';

type Look = Required<
  Pick<BackdropProps, 'on' | 'kind' | 'picture' | 'intensity' | 'grain' | 'color' | 'interactive'>
>;

/** The background as the person set it in Appearance. */
export function useBackdropLook(): Look {
  const on = useSetting('appearance.backdrop');
  const kind = useSetting('appearance.backdropKind');
  const picture = useSetting('appearance.backdropPictureStamp');
  const interactive = useSetting('appearance.backdropInteractive');
  const intensity = useSetting('appearance.backdropIntensity');
  const grain = useSetting('appearance.backdropDotSize');
  const color = useSetting('appearance.backdropColor');
  return { on, kind, picture, interactive, intensity, grain, color };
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
