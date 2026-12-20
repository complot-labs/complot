import {
  type Appearance,
  DEFAULT_PHONE,
  type DeviceSourceId,
  type Orientation,
  PHONES,
} from '../../../../shared/device';
import { host } from '../../../lib/host';

/** What a Device tab remembers (merged into its state in the thread's panel). */
export interface DeviceTabState {
  /** Where the screen's picture comes from. */
  readonly source: DeviceSourceId;
  readonly model: string;
  readonly orientation: Orientation;
  readonly appearance: Appearance;
  /** The page of the device's own browser that shows the web build. */
  readonly tabId: string | null;
  /** The terminal the tab started the dev server in. */
  readonly sessionId: string | null;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' && value.length <= 200 ? value : null;

export function readDeviceState(raw: Readonly<Record<string, unknown>>): DeviceTabState {
  return {
    source: 'web',
    model: PHONES.some((phone) => phone.id === raw.model) ? (raw.model as string) : DEFAULT_PHONE,
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    appearance: raw.appearance === 'dark' ? 'dark' : 'light',
    tabId: text(raw.tabId),
    sessionId: text(raw.sessionId),
  };
}

/**
 * A source of the device's screen. Each one says how it lets go of what it
 * holds when its tab closes: the web build's page today; a session that costs
 * by the minute later, which must always end with its tab.
 */
export interface DeviceSource {
  readonly id: DeviceSourceId;
  release(state: DeviceTabState): void;
}

export const SOURCES: Readonly<Record<DeviceSourceId, DeviceSource>> = {
  web: {
    id: 'web',
    // The dev server is the person's: it runs in a terminal tab of its own and stays.
    release: (state) => {
      if (state.tabId !== null) {
        void host.call('browser.close', { tabId: state.tabId }).catch(() => undefined);
      }
    },
  },
};
