import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { Dialog } from '../../ui';
import { closeSettings, settingsDialog } from './dialog-store';
import { fetchOnce } from './fetch-once';
import { peelEscapeLayer } from './runtime';
import './palette';
import { settingsStrings } from './strings';

/**
 * Everything inside the dialog is no part of the app's start: the pages and
 * their styles are fetched once the window is at rest, so the first opening
 * finds them on hand and draws them with the dialog, as every later one does.
 */
const workspace = fetchOnce(() => import('./SettingsWorkspace'));
/** Opened before the fetch has ended, the dialog waits for its pages through this one. */
const AwaitedWorkspace = lazy(workspace.load);
/** The pages as an opening draws them: on hand, or waited for. */
const pagesNow = () => workspace.ready() ?? AwaitedWorkspace;

/** How long after the start the pages are fetched at the latest, when the window never rests. */
const FETCH_WITHIN_MS = 4000;

/**
 * The Settings dialog (Ctrl+,). Its pages, rows and search index come from
 * the schema in `src/shared/settings-schema` and from what features
 * registered in `registries/settings-sections.ts`.
 */
export function SettingsDialog() {
  const s = useStrings(settingsStrings);
  const { open } = useStore(settingsDialog);
  const searchField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const idle = window.requestIdleCallback?.(
      // A fetch that fails here is tried again by the opening.
      () => void workspace.load().catch(() => undefined),
      { timeout: FETCH_WITHIN_MS },
    );
    return () => {
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, []);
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
      initialFocus={searchField}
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
