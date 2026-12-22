import { lazy, Suspense, useEffect } from 'react';
import { AppServices } from '../features/notify/AppServices';
import { settingsDialog } from '../features/settings/dialog-store';
import { SettingsDialog } from '../features/settings/SettingsDialog';
import { ErrorBoundary } from '../features/shell/ErrorBoundary';
import {
  afterFirstPicture,
  drawFirstPicture,
  firstPictureHeld,
  onFirstPictureFree,
} from '../features/shell/first-picture';
import { currentPlace } from '../features/shell/place';
import { Shell } from '../features/shell/Shell';
import { useStorageFault } from '../features/storage/fault';
import { StorageFaultScreen } from '../features/storage/StorageFaultScreen';
import { useAppearance } from '../lib/appearance';
import { bridge } from '../lib/bridge';
import { launchMarks, markLaunch } from '../lib/launch';
import { fetchAllAhead } from '../lib/parts';
import { useRoute } from '../lib/route';
import { getSetting } from '../lib/settings';
import { type ShortcutContext, useShortcutDispatcher } from '../lib/shortcuts';
import { shortcuts } from '../registries/shortcuts';
import { isModalOpen } from '../ui/modal-state';
import { UiProvider } from '../ui/UiProvider';
import { WindowQuestion } from './WindowQuestion';

const shortcutContext: ShortcutContext = {
  place: currentPlace,
  inProgram,
  modalOpen: () => settingsDialog.get().open || isModalOpen(),
};

/** A terminal of the Terminals view has the keys. */
function inProgram(): boolean {
  return document.activeElement?.closest('.xterm')?.closest('.desk-term') != null;
}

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
  const { fault, doing } = useStorageFault();
  const devId = DevRoute === undefined ? undefined : /^\/dev\/?(.*)$/.exec(route)?.[1];

  useEffect(() => {
    markLaunch('drawn');
    let frame = 0;
    let told = false;
    // Main shows the window once it is painted, so it never shows unpainted.
    const tell = (): void => {
      if (told) return;
      told = true;
      stop();
      clearTimeout(limit);
      cancelAnimationFrame(frame);
      drawFirstPicture();
      markLaunch('whole');
      setTimeout(() => bridge.window.ready(launchMarks()), 0);
    };
    // A frame after the last part of the first picture has drawn: the screen the person left.
    const look = (): void => {
      if (!firstPictureHeld()) drawFirstPicture();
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
  // The parts fetched apart (the terminal, the file viewer, Settings: half of the app's code)
  // are read once the window shows and rests, one at each rest. What the first picture needs of
  // them is asked for by what draws it.
  useEffect(() => afterFirstPicture(() => void fetchAllAhead()), []);

  if (fault !== null) {
    return (
      <ErrorBoundary>
        <UiProvider>
          <StorageFaultScreen fault={fault} doing={doing} />
        </UiProvider>
      </ErrorBoundary>
    );
  }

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
