import { createElement, lazy } from 'react';
import type { DockTab } from '../../../../shared/dock';
import { host } from '../../../lib/host';
import { currentStrings, useStrings } from '../../../lib/i18n';
import type { PanelTabKind } from '../../code/workbench';
import { frontTab } from '../actions';
import type { DockKindExtra, TabLook } from '../kinds';
import { dockStrings } from '../strings';
import { pageName, readState, shownAddress } from './address';
import { forgetPage, liveUrl, usePage } from './pages';
import { requestUrl, routeBrowser } from './route';
import { browserTabStrings } from './strings';

/** The longest address a tab's tooltip spells out. */
const TIP_LENGTH = 120;

/**
 * A browser tab in the strip: the page's own name and icon, a sign while it
 * loads. Read from the pages the host reports, so a tab that is not in front
 * (and so has no body) still says what it holds; a page that is not loaded
 * shows what the tab remembers of it.
 */
function useLook(tab: DockTab): TabLook {
  const s = useStrings(browserTabStrings);
  const state = readState(tab.state);
  const page = usePage(state.tabId) ?? null;
  const live = page !== null && page.url !== '' && page.url !== 'about:blank';
  // A page that did not load is named by the address that failed, not by the page before it.
  const failed = page?.error ?? null;
  const url = failed !== null ? failed.url : live ? page.url : (state.url ?? '');
  const title = pageName(
    failed !== null ? null : page !== null ? page.title : state.title,
    url,
    s.newPage,
  );
  return {
    title,
    icon: 'globe',
    ...(page !== null && page.favicon !== null
      ? { leading: createElement('img', { src: page.favicon, alt: '', draggable: false }) }
      : {}),
    mark: page?.loading === true ? 'busy' : null,
    tip: url === '' ? title : shownAddress(url).slice(0, TIP_LENGTH),
  };
}

/**
 * Browser: pages of the person's own browser profile. Several tabs; one
 * opens by itself in every thread, empty — no page loads until the person
 * asks for one.
 */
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
    useLook,
    route: (request, tabs, context) =>
      routeBrowser(requestUrl(request), tabs, frontTab(context)?.id ?? null, liveUrl),
    // Closing the tab closes its page: the engine tab is the costly part.
    afterClose: (tab) => {
      const { tabId } = readState(tab.state);
      if (tabId === null) return;
      forgetPage(tabId);
      void host.call('browser.close', { tabId }).catch(() => undefined);
    },
    shortcut: 'dock.showBrowser',
    nativeView: true,
  },
};
