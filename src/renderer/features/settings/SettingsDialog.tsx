import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { fetchOnce } from '../../lib/fetch-once';
import { useStrings } from '../../lib/i18n';
import { fetchAhead } from '../../lib/parts';
import { useStore } from '../../lib/store';
import { Dialog } from '../../ui';
import { afterFirstPicture } from '../shell/first-picture';
import { closeSettings, settingsDialog } from './dialog-store';
import { peelEscapeLayer } from './runtime';
import './palette';
import { settingsStrings } from './strings';

/**
 * Everything inside the dialog is no part of the app's start: the pages and
 * their styles are fetched ahead while the window starts (`lib/parts`), so the
 * first opening finds them on hand and draws them with the dialog, as every
 * later one does.
 */
const workspace = fetchOnce(() => import('./SettingsWorkspace'));
fetchAhead(workspace.load);
/** For pages that could not be fetched: the dialog opens all the same and asks for them again. */
const AwaitedWorkspace = lazy(workspace.load);
/** The pages as an opening draws them. */
const pagesNow = () => workspace.ready() ?? AwaitedWorkspace;

/**
 * Asked for in the window's first moments, before its pages are here, the dialog opens with them
 * a moment later: never an empty box that fills.
 */
function useOpenWithPages(open: boolean): boolean {
  const [waited, setWaited] = useState(false);
  const waits = open && !waited && workspace.ready() === null;
  useEffect(() => {
    if (!waits) return;
    let live = true;
    const done = (): void => {
      if (live) setWaited(true);
    };
    workspace.load().then(done, done);
    return () => {
      live = false;
    };
  }, [waits]);
  return open && !waits;
}

/**
 * The Settings dialog (Ctrl+,). Its pages, rows and search index come from
 * the schema in `src/shared/settings-schema` and from what features
 * registered in `registries/settings-sections.ts`.
 */
export function SettingsDialog() {
  const s = useStrings(settingsStrings);
  const open = useOpenWithPages(useStore(settingsDialog).open);
  const searchField = useRef<HTMLInputElement>(null);
  // What the pages show is read once the window rests, so the first opening draws every page
  // with its values and its list of pages as it stays: nothing empty that fills a moment later.
  useEffect(
    () =>
      afterFirstPicture(() => {
        void import('./data/stores').then((stores) => stores.readAhead()).catch(() => undefined);
      }),
    [],
  );
  // Chosen as the dialog opens and kept until the next opening, its way out included: pages
  // that arrive meanwhile come in through the one that waits for them, and nothing that is
  // open, or closing, is drawn a second time.
  const [drawn, setDrawn] = useState(() => ({ open, Workspace: pagesNow() }));
  if (drawn.open !== open) setDrawn({ open, Workspace: open ? pagesNow() : drawn.Workspace });
  const Workspace = drawn.Workspace;
  return (
    <Dialog
      open={open}
      size="lg"
      bare
      title={s.title}
      initialFocus="panel"
      onOpenChange={(next, reason) => {
        if (next) return;
        // Escape peels one layer at a time; the dialog is the last one.
        if (reason === 'escape-key' && peelEscapeLayer()) return;
        closeSettings();
      }}
    >
      <Suspense fallback={null}>
        <Workspace searchField={searchField} />
      </Suspense>
    </Dialog>
  );
}
