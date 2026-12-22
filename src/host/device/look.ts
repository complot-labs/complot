/**
 * A Code thread's agent and its Device tab: what each drawn phone is, why it shows no app when it
 * shows none, and its turn. The side panel's tools ask here (`PanelDevices`); the web build's page
 * is the browser's own to read and act on. Looking starts nothing.
 */
import { phoneById } from '../../shared/device';
import type { PanelDevice, PanelDevices } from '../browser/service';

export interface DeviceLooksOptions {
  /** The dev server's terminal runs a command now (it is starting, or serving). */
  readonly serverWorking: (sessionId: string | null) => boolean;
  readonly emit: (event: 'agentRotate', payload: { threadId: string; dockTabId: string }) => void;
  /** How much smaller than its own pixels the phone's page is drawn (`device.show`'s scale). */
  readonly shrinkOf?: (pageTabId: string) => number;
}

export class DeviceLooks implements PanelDevices {
  readonly #o: DeviceLooksOptions;

  constructor(options: DeviceLooksOptions) {
    this.#o = options;
  }

  shrink(pageTabId: string): number {
    return this.#o.shrinkOf?.(pageTabId) ?? 1;
  }

  now(device: PanelDevice): { what: string; state: string } {
    const phone = phoneById(device.model);
    const [w, h] =
      device.orientation === 'landscape'
        ? [phone.height, phone.width]
        : [phone.width, phone.height];
    return {
      what: `"the project's web build on a drawn ${phone.name}" ${w}×${h} ${device.orientation}`,
      // Said only when its page is not there: the browser knows when it is.
      state: this.#o.serverWorking(device.sessionId)
        ? 'The Device tab is starting the dev server: the app is not shown yet. Ask again in a moment.'
        : 'The Device tab shows no app: its dev server is not running. The person starts it there; nothing is started for you.',
    };
  }

  rotate(threadId: string, device: PanelDevice): string {
    this.#o.emit('agentRotate', { threadId, dockTabId: device.dockTabId });
    const upright = device.orientation === 'landscape';
    return device.two === true
      ? `Both drawn phones are turned ${upright ? 'upright' : 'on their side'}.`
      : `The drawn phone is turned ${upright ? 'upright' : 'on its side'}.`;
  }
}
