import type { DockTab } from '../../../../shared/dock';
import { currentStrings, useStrings } from '../../../lib/i18n';
import { lazyPart } from '../../../lib/parts';
import type { PanelTabKind, ThreadContext } from '../../code/workbench';
import { type DockKindExtra, registerDockKind, type TabLook } from '../kinds';
import { closedIn, followProjects, isHome } from './projects';
import { readDeviceState, SOURCES } from './sources';
import { deviceStrings } from './strings';

/**
 * The Device tab kind: a phone with an app of the thread's folder on it. Light
 * on purpose: the tab's body (and the phone) load the first time it is in front.
 */

const DeviceTab = lazyPart(() => import('./DeviceTab'));

function useLook(): TabLook {
  const s = useStrings(deviceStrings);
  return { title: s.device, icon: 'smartphone' };
}

const seam: Omit<PanelTabKind, 'Component'> = {
  id: 'device',
  title: () => currentStrings(deviceStrings).device,
  icon: 'smartphone',
  order: 50,
};

function extra(): DockKindExtra {
  return {
    home: isHome,
    Component: DeviceTab,
    useLook,
    afterClose: (tab: DockTab, context: ThreadContext) => {
      const state = readDeviceState(tab.state);
      // Every source lets go, not only the one in front: a tab may have used both.
      for (const source of Object.values(SOURCES)) source.release(state, tab.id);
      closedIn(context);
    },
  };
}

/**
 * Registers the kind with the side panel and follows the thread on screen.
 * Whether it is a home tab depends on the thread's folder and on what the
 * person did there: when that answer changes, the kind is registered again so
 * every panel reads it anew. `bridge` is what the seam draws for it.
 */
export function registerDevice(bridge: PanelTabKind['Component']): () => void {
  let undo = registerDockKind(seam, extra(), bridge);
  const offFollow = followProjects(() => {
    const previous = undo;
    undo = registerDockKind(seam, extra(), bridge);
    previous();
  });
  return () => {
    offFollow();
    undo();
  };
}
