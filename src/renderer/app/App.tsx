import { lazy, Suspense, useEffect } from 'react';
import { AppServices } from '../features/notify/AppServices';
import { settingsDialog } from '../features/settings/dialog-store';
import { SettingsDialog } from '../features/settings/SettingsDialog';
import { ErrorBoundary } from '../features/shell/ErrorBoundary';
import { firstPictureHeld, onFirstPictureFree } from '../features/shell/first-picture';
import { Shell } from '../features/shell/Shell';
import { useAppearance } from '../lib/appearance';
import { bridge } from '../lib/bridge';
import { fetchAllAhead } from '../lib/parts';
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

/** The longest the window waits for the screen the person left before it shows anyway. */
const FIRST_PICTURE_LIMIT_MS = 2500;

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
    let frame = 0;
    let told = false;
    // Main shows the window once it is painted, so it never shows unpainted.
    const tell = (): void => {
      if (told) return;
      told = true;
      stop();
      clearTimeout(limit);
      cancelAnimationFrame(frame);
      setTimeout(() => bridge.window.ready(), 0);
    };
    // The parts fetched apart are read while the window waits for the host, so their styles
    // land before it shows: a sheet that lands later restyles the whole page in front of him.
    void fetchAllAhead();
    // A frame after the last part of the first picture has drawn: the screen the person left.
    const look = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!firstPictureHeld()) tell();
      });
    };
    const stop = onFirstPictureFree(look);
    // A host that does not answer never keeps the window from showing.
    const limit = setTimeout(tell, FIRST_PICTURE_LIMIT_MS);
    look();
    return () => {
      stop();
      clearTimeout(limit);
      cancelAnimationFrame(frame);
    };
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
