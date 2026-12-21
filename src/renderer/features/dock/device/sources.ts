import { type Appearance, type Orientation, PHONES } from '../../../../shared/device';
import { host } from '../../../lib/host';

/** What a Device tab remembers (merged into its state in the thread's panel). */
export interface DeviceTabState {
  /** The drawn phone this tab shows; null before one was picked here (the project's then). */
  readonly model: string | null;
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
    model: PHONES.some((phone) => phone.id === raw.model) ? (raw.model as string) : null,
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    appearance: raw.appearance === 'dark' ? 'dark' : 'light',
    tabId: text(raw.tabId),
    sessionId: text(raw.sessionId),
  };
}

/**
 * A closed Device tab lets go of its page. The dev server is the person's: it runs in a terminal
 * tab of its own and stays.
 */
export function releaseDevice(state: DeviceTabState): void {
  if (state.tabId !== null) {
    void host.call('browser.close', { tabId: state.tabId }).catch(() => undefined);
  }
}
