import type { ShortcutDefinition } from '../../../lib/shortcuts';
import { type GridKeys, gridHasKeys, withGrid } from './keys';
import { gridStrings } from './strings';

/**
 * The screen of terminals from the keyboard, only while the keys are in it. What is typed to a
 * tool, and every key it is worked with, still reaches it: none of them takes Ctrl+Alt with an
 * arrow at its prompt, nor Ctrl with the page keys. The ones the side panel has too do there what
 * they always did (`yields`).
 */
const key = (
  binding: string,
  word: keyof Omit<(typeof gridStrings)['en'], 'page'>,
  run: (keys: GridKeys) => void,
): ShortcutDefinition => ({
  binding,
  scope: 'terminals',
  label: (language) => gridStrings[language][word],
  when: gridHasKeys,
  yields: true,
  run: () => withGrid(run),
});

export const deskGridShortcuts = {
  'desk.left': key('Ctrl+Alt+ArrowLeft', 'goLeft', (grid) => grid.go('left')),
  'desk.right': key('Ctrl+Alt+ArrowRight', 'goRight', (grid) => grid.go('right')),
  'desk.up': key('Ctrl+Alt+ArrowUp', 'goUp', (grid) => grid.go('top')),
  'desk.down': key('Ctrl+Alt+ArrowDown', 'goDown', (grid) => grid.go('bottom')),
  'desk.splitLeft': key('Ctrl+Alt+Shift+ArrowLeft', 'splitLeft', (grid) => grid.split('left')),
  'desk.splitRight': key('Ctrl+Alt+Shift+ArrowRight', 'splitRight', (grid) => grid.split('right')),
  'desk.splitUp': key('Ctrl+Alt+Shift+ArrowUp', 'splitUp', (grid) => grid.split('top')),
  'desk.splitDown': key('Ctrl+Alt+Shift+ArrowDown', 'splitDown', (grid) => grid.split('bottom')),
  'desk.fullSize': key('Ctrl+Shift+M', 'toggleFullSize', (grid) => grid.fullSize()),
  'desk.close': key('Ctrl+Alt+W', 'closeTerminal', (grid) => grid.close()),
  'desk.nextPage': key('Ctrl+PageDown', 'nextPage', (grid) => grid.turn(1)),
  'desk.previousPage': key('Ctrl+PageUp', 'previousPage', (grid) => grid.turn(-1)),
  'desk.toNextPage': key('Ctrl+Shift+PageDown', 'toNextPage', (grid) => grid.carry(1)),
  'desk.toPreviousPage': key('Ctrl+Shift+PageUp', 'toPreviousPage', (grid) => grid.carry(-1)),
} satisfies Record<string, ShortcutDefinition>;
