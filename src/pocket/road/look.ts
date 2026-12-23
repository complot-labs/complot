/** How the app is set on the computer, taken when the way opens and as it changes there. */

import type { PocketLook } from '../../shared/pocket';
import { host } from '../host';
import { type Look, takeLook } from '../settings';

const asSettings = (look: PocketLook): Look => ({
  'general.language': look.language,
  'appearance.accent': look.accent,
  'appearance.accentColor': look.accentColor,
  'appearance.contrast': look.contrast,
  'appearance.diffPalette': look.diffPalette,
  'sessions.showReasoning': look.showReasoning,
  'hosting.mergeMethod': look.mergeMethod,
  'hosting.deleteBranchOnMerge': look.deleteBranchOnMerge,
  'ship.defaultBranch': look.defaultBranch,
});

export function followLook(): void {
  host.on('pocket.lookChanged', (look) => takeLook(asSettings(look)));
  const read = (): void => {
    host
      .call('pocket.look')
      .then((look) => takeLook(asSettings(look)))
      .catch(() => undefined);
  };
  host.onStatus((status) => {
    if (status === 'connected') read();
  });
  if (host.status === 'connected') read();
}
