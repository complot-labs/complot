import { lazy } from 'react';
import { currentStrings } from '../../../lib/i18n';
import type { PanelTabKind } from '../../code/workbench';
import type { DockKindExtra } from '../kinds';
import { dockStrings } from '../strings';

export const fileKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'file',
    title: () => currentStrings(dockStrings).file,
    icon: 'file-text',
    order: 25,
  },
  extra: {
    multiple: true,
    home: false,
    addable: false,
    Component: lazy(() => import('./FileTab')),
  },
};
