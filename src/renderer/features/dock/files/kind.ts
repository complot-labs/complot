import { lazy } from 'react';
import { currentStrings } from '../../../lib/i18n';
import type { PanelTabKind } from '../../code/workbench';
import type { DockKindExtra } from '../kinds';
import { dockStrings } from '../strings';

/** Files: the tree of the thread's folder. One tab. */
export const filesKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'files',
    title: () => currentStrings(dockStrings).files,
    icon: 'folder-tree',
    order: 20,
  },
  extra: {
    Component: lazy(() => import('./FilesTab')),
    shortcut: 'dock.showFiles',
  },
};
