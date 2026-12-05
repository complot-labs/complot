import { lazy } from 'react';
import { currentStrings } from '../../../lib/i18n';
import type { PanelTabKind } from '../../code/workbench';
import type { DockKindExtra } from '../kinds';
import { dockStrings } from '../strings';

export const terminalKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'terminal',
    title: () => currentStrings(dockStrings).terminal,
    icon: 'terminal',
    order: 30,
  },
  extra: {
    multiple: true,
    Component: lazy(() => import('./TerminalTab')),
  },
};
