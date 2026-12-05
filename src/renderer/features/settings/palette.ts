import type { Language } from '../../../shared/i18n';
import { commandPalette, type PaletteCommand } from '../../ui/palette-store';

/**
 * Settings in the command palette: what is typed there is looked up in the
 * same index the dialog searches. The index comes with the dialog's pages,
 * which are loaded on first use, so the first word typed fetches it.
 */
let find: ((query: string, language: Language) => PaletteCommand[]) | null = null;
let asked = false;

commandPalette.addSource({
  id: 'settings',
  find(query, language) {
    if (find !== null) return find(query, language);
    if (!asked) {
      asked = true;
      void import('./palette-find')
        .then((module) => {
          find = module.findSettings;
          commandPalette.changed();
        })
        .catch(() => {
          asked = false;
        });
    }
    return [];
  },
});
