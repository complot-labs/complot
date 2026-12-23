import {
  type Appearance,
  DEFAULT_PHONE,
  type Orientation,
  PHONES,
} from '../../../../shared/device';
import { host } from '../../../lib/host';

/** What a Device tab remembers (merged into its state in the thread's panel). */
export interface DeviceTabState {
  /** The drawn phone this tab shows; null before one was picked here (the project's then). */
  readonly model: string | null;
  /** The phone beside it; null while there is one. */
  readonly secondModel: string | null;
  /** Of both. */
  readonly orientation: Orientation;
  readonly appearance: Appearance;
  /** The page of the device's own browser that shows the web build. */
  readonly tabId: string | null;
  /** The second phone's own page. */
  readonly secondTabId: string | null;
  /** The terminal the tab started the dev server in. */
  readonly sessionId: string | null;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' && value.length <= 200 ? value : null;
const phone = (value: unknown): string | null =>
  PHONES.some((item) => item.id === value) ? (value as string) : null;

export function readDeviceState(raw: Readonly<Record<string, unknown>>): DeviceTabState {
  return {
    model: phone(raw.model),
    secondModel: phone(raw.secondModel),
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    appearance: raw.appearance === 'dark' ? 'dark' : 'light',
    tabId: text(raw.tabId),
    secondTabId: text(raw.secondTabId),
    sessionId: text(raw.sessionId),
  };
}

/** What a phone among a project's terminals remembers, in a tab of the project's own panel. */
export interface PhoneState {
  readonly model: string;
  readonly orientation: Orientation;
  readonly appearance: Appearance;
  readonly tabId: string | null;
  readonly sessionId: string | null;
  /** The folder whose app it shows: a terminal's own copy; null, the project's. */
  readonly cwd: string | null;
  /** When the person closed it; null while it stands. */
  readonly closedAt: number | null;
}

export function readPhone(raw: Readonly<Record<string, unknown>>): PhoneState {
  const { model, orientation, appearance, tabId, sessionId } = readDeviceState(raw);
  const { cwd, closedAt } = raw;
  return {
    model: model ?? DEFAULT_PHONE,
    orientation,
    appearance,
    tabId,
    sessionId,
    cwd: typeof cwd === 'string' && cwd !== '' ? cwd : null,
    closedAt: typeof closedAt === 'number' ? closedAt : null,
  };
}

/**
 * The phones a Device tab draws: the project's, as last picked in any thread of it (`picked`);
 * before any pick, the tab's own, else the first of the list.
 */
export function phonesOf(
  picked: readonly string[] | null,
  state: Pick<DeviceTabState, 'model' | 'secondModel'>,
): readonly [string, ...string[]] {
  const [first, second] = picked ?? [state.model, state.secondModel];
  return second == null ? [first ?? DEFAULT_PHONE] : [first ?? DEFAULT_PHONE, second];
}

/** A phone's page goes: the phone was taken away, or its tab closed. */
export function closePage(tabId: string): void {
  void host.call('browser.close', { tabId }).catch(() => undefined);
}

/**
 * A closed Device tab lets go of its pages. The dev server is the person's: it runs in a terminal
 * of its own and stays.
 */
export function releaseDevice(state: DeviceTabState): void {
  for (const tabId of [state.tabId, state.secondTabId]) if (tabId !== null) closePage(tabId);
}
