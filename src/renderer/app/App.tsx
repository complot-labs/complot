import { lazy, Suspense, useEffect } from 'react';
import { AppServices } from '../features/notify/AppServices';
import { settingsDialog } from '../features/settings/dialog-store';
import { SettingsDialog } from '../features/settings/SettingsDialog';
import { ErrorBoundary } from '../features/shell/ErrorBoundary';
import { Shell } from '../features/shell/Shell';
import { useAppearance } from '../lib/appearance';
import { bridge } from '../lib/bridge';
import { useRoute } from '../lib/route';
import { getSetting } from '../lib/settings';
import { type ShortcutContext, useShortcutDispatcher } from '../lib/shortcuts';
import { shortcuts } from '../registries/shortcuts';
import { isModalOpen } from '../ui/modal-state';
import { UiProvider } from '../ui/UiProvider';
import { WindowQuestion } from './WindowQuestion';

const shortcutContext: ShortcutContext = {
  section: () => getSetting('workspace.section'),
  modalOpen: () => settingsDialog.get().open || isModalOpen(),
};

const bindingOverrides = () => getSetting('shortcuts.bindings');

/** Compiled out of the release package (the flag is a build-time constant). */
const DevRoute = import.meta.env.COMPLOT_DEV_PAGES
  ? lazy(() => import('../dev/DevRoute'))
  : undefined;

export function App() {
  useAppearance();
  useShortcutDispatcher(shortcuts, shortcutContext, bindingOverrides);
  const route = useRoute();
  const devId = DevRoute === undefined ? undefined : /^\/dev\/?(.*)$/.exec(route)?.[1];

  useEffect(() => {
    // Tell main after the first frame is on screen, so the window never shows unpainted.
    const frame = requestAnimationFrame(() => setTimeout(() => bridge.window.ready(), 0));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <ErrorBoundary>
      <UiProvider>
        {DevRoute !== undefined && devId !== undefined ? (
          <Suspense>
            <DevRoute id={devId} />
          </Suspense>
        ) : (
          <Shell />
        )}
        <SettingsDialog />
        <AppServices welcome={devId === undefined} />
        <WindowQuestion />
      </UiProvider>
    </ErrorBoundary>
  );
}
