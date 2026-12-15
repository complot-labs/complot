import { lazy } from 'react';
import { currentStrings } from '../../../lib/i18n';
import type { PanelTabKind } from '../../code/workbench';
import type { DockKindExtra } from '../kinds';
import { environmentStrings } from './strings';

/**
 * Environment: the panel's first face. Where the thread runs, what it changed, who works in it
 * and what it keeps running, as separate cards. One tab, in every thread.
 */
export const environmentKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'environment',
    title: () => currentStrings(environmentStrings).environment,
    icon: 'layers',
    order: 0,
  },
  extra: {
    Component: lazy(() => import('./EnvironmentTab')),
  },
};
