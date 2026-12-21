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
  /** The Android device shown (the debug bridge's serial). */
  readonly serial: string | null;
  /** The emulator device the tab started and shows once Android is up in it. */
  readonly want: string | null;
  /** The terminal the tab started the project's own Android build in. */
  readonly buildId: string | null;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' && value.length <= 200 ? value : null;

export function readDeviceState(raw: Readonly<Record<string, unknown>>): DeviceTabState {
  return {
    source: raw.source === 'android' ? 'android' : 'web',
    model: PHONES.some((phone) => phone.id === raw.model) ? (raw.model as string) : DEFAULT_PHONE,
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    appearance: raw.appearance === 'dark' ? 'dark' : 'light',
    tabId: text(raw.tabId),
    sessionId: text(raw.sessionId),
    serial: text(raw.serial),
    want: text(raw.want),
    buildId: text(raw.buildId),
  };
}

/**
 * A source of the device's screen. Each one says how it lets go of what it
 * holds when its tab closes: the web build's page, the emulator the tab
 * started; a session that costs by the minute later, which must always end
 * with its tab.
 */
export interface DeviceSource {
  readonly id: DeviceSourceId;
  release(state: DeviceTabState, tabId: string): void;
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
  android: {
    id: 'android',
    // An emulator the tab started ends with it, by the bridge's own command. A phone stays on.
    release: (_state, tabId) => {
      void host.call('device.androidRelease', { tabId }).catch(() => undefined);
    },
  },
};
