import { lazy } from 'react';
import { currentStrings } from '../../../lib/i18n';
import type { PanelTabKind } from '../../code/workbench';
import type { DockKindExtra } from '../kinds';
import { dockStrings } from '../strings';

export const browserKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'browser',
    title: () => currentStrings(dockStrings).browser,
    icon: 'globe',
    order: 40,
  },
  extra: {
    multiple: true,
    Component: lazy(() => import('./BrowserTab')),
  },
};
