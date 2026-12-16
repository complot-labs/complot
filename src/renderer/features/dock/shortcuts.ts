import { getSetting } from '../../lib/settings';
import type { ShortcutDefinition } from '../../lib/shortcuts';
import { activeThread, panelFill } from '../code/workbench';
import { closeTab, frontTab, showKind, stepTabs } from './actions';
import { dockStrings } from './strings';

/** The side panel from the keyboard. They act on the thread on screen; without one they do nothing. */
function withPanel(run: (context: NonNullable<ReturnType<typeof activeThread.get>>) => void): void {
  const context = activeThread.get();
  if (context !== null && getSetting('workspace.panelOpen')) run(context);
}

export const dockShortcuts = {
  'dock.showFiles': {
    binding: 'Ctrl+Shift+E',
    scope: 'code',
    label: (language) => dockStrings[language].showFiles,
    run: () => showKind('files'),
  },
  'dock.showTerminal': {
    binding: 'Ctrl+J',
    scope: 'code',
    label: (language) => dockStrings[language].showTerminal,
    run: () => showKind('terminal'),
  },
  'dock.showBrowser': {
    binding: 'Ctrl+Shift+B',
    scope: 'code',
    label: (language) => dockStrings[language].showBrowser,
    run: () => showKind('browser'),
  },
  'dock.nextTab': {
    binding: 'Ctrl+PageDown',
    scope: 'code',
    label: (language) => dockStrings[language].nextTab,
    run: () => withPanel((context) => stepTabs(context, 1)),
  },
  'dock.previousTab': {
    binding: 'Ctrl+PageUp',
    scope: 'code',
    label: (language) => dockStrings[language].previousTab,
    run: () => withPanel((context) => stepTabs(context, -1)),
  },
  'dock.fillTerminal': {
    binding: 'Ctrl+Shift+M',
    scope: 'code',
    label: (language) => dockStrings[language].fillTerminal,
    run: () =>
      withPanel((context) => {
        if (frontTab(context)?.kind !== 'terminal') return;
        panelFill.set(context.threadId, !panelFill.has(context.threadId));
      }),
  },
  'dock.closeTab': {
    binding: 'Ctrl+Alt+W',
    scope: 'code',
    label: (language) => dockStrings[language].closeTab,
    run: () =>
      withPanel((context) => {
        const tab = frontTab(context);
        if (tab !== null) void closeTab(context, tab.id);
      }),
  },
} satisfies Record<string, ShortcutDefinition>;
