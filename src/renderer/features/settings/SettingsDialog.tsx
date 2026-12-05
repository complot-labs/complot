import { lazy, Suspense, useRef } from 'react';
import { useStrings } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { Dialog } from '../../ui';
import { closeSettings, settingsDialog } from './dialog-store';
import { peelEscapeLayer } from './runtime';
import './palette';
import { settingsStrings } from './strings';

/**
 * Everything inside the dialog is loaded the first time it opens: the pages
 * and their styles are no part of the app's start.
 */
const SettingsWorkspace = lazy(() => import('./SettingsWorkspace'));

/**
 * The Settings dialog (Ctrl+,). Its pages, rows and search index come from
 * the schema in `src/shared/settings-schema` and from what features
 * registered in `registries/settings-sections.ts`.
 */
export function SettingsDialog() {
  const s = useStrings(settingsStrings);
  const { open } = useStore(settingsDialog);
  const searchField = useRef<HTMLInputElement>(null);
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
        <SettingsWorkspace searchField={searchField} />
      </Suspense>
    </Dialog>
  );
}
