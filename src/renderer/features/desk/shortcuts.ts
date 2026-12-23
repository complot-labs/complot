import type { ShortcutDefinition } from '../../lib/shortcuts';
import { deskStrings } from './strings';

/**
 * The keys of the Terminals view that are not the grid's own (`grid/shortcuts.ts`). A program in
 * a terminal hears Ctrl with a letter, so these take Shift too: a terminal has no word for that,
 * and no coding tool uses it. This file imports no interface code; what each key does is
 * installed by the view (`commands.ts`).
 */
export type DeskKey = 'view' | 'newTerminal' | 'all' | 'search' | 'find' | 'clear' | 'hide';

let handler: (key: DeskKey) => void = () => undefined;
let ready: (key: DeskKey) => boolean = () => false;

export function setDeskKeyHandler(
  next: (key: DeskKey) => void,
  can: (key: DeskKey) => boolean,
): void {
  handler = next;
  ready = can;
}

export const deskShortcuts = {
  'desk.view': {
    binding: 'Ctrl+Shift+T',
    scope: 'global',
    label: (language) => deskStrings[language].switchView,
    run: () => handler('view'),
  },
  'desk.newTerminal': {
    binding: 'Ctrl+Shift+N',
    scope: 'terminals',
    label: (language) => deskStrings[language].newTerminal,
    run: () => handler('newTerminal'),
  },
  'desk.all': {
    binding: 'Ctrl+Shift+A',
    scope: 'terminals',
    label: (language) => deskStrings[language].allTerminals,
    run: () => handler('all'),
  },
  'desk.search': {
    binding: 'Ctrl+Shift+P',
    scope: 'terminals',
    label: (language) => deskStrings[language].searchPlaceholder,
    run: () => handler('search'),
  },
  'desk.find': {
    binding: 'Ctrl+Shift+F',
    scope: 'terminals',
    label: (language) => deskStrings[language].find,
    when: () => ready('find'),
    run: () => handler('find'),
  },
  'desk.clear': {
    binding: 'Ctrl+Shift+K',
    scope: 'terminals',
    label: (language) => deskStrings[language].clear,
    when: () => ready('clear'),
    run: () => handler('clear'),
  },
  'desk.hide': {
    binding: 'Ctrl+Shift+H',
    scope: 'terminals',
    label: (language) => deskStrings[language].hideOrShow,
    when: () => ready('hide'),
    run: () => handler('hide'),
  },
} satisfies Record<string, ShortcutDefinition>;
