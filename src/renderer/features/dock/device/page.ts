import { useEffect, useRef } from 'react';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useBrowserTab } from '../../browser/views';
import type { DockTabProps } from '../kinds';

/** The page of the device's own browser: opened the first time it is needed, again if it closed. */
export function useDevicePage(
  tabId: string | null,
  /** What the tab remembers the page under. */
  name: 'tabId' | 'secondTabId',
  wanted: boolean,
  remember: DockTabProps['remember'],
): string | null {
  const page = useBrowserTab(tabId ?? 'none');
  const opening = useRef(false);
  const gone = tabId === null || page === null;
  useEffect(() => {
    if (!wanted || !gone || opening.current) return;
    opening.current = true;
    host
      .call('browser.open', { profile: 'device', url: null })
      .then((opened) => remember({ [name]: opened.id }))
      .catch((error: unknown) => reportError('error', error))
      .finally(() => {
        opening.current = false;
      });
  }, [wanted, gone, name, remember]);
  return gone || page === undefined ? null : tabId;
}
