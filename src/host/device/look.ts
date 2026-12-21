/**
 * A Code thread's agent and its Device tab: what the device is, its screen in words and in a
 * picture, and its acts. The side panel's tools ask here (`PanelDevices`); the web build's page
 * is the browser's own to read and act on, so only an Android device is read and acted on here.
 * Looking starts nothing and resumes no picture stream: a look takes one still of its own.
 */
import type { Logger } from '../../node/log';
import { ANDROID_KEYS } from '../../shared/android';
import { type DeviceAgentPointer, phoneById } from '../../shared/device';
import type { DeviceAct, PanelDevice, PanelDevices } from '../browser/service';
import { ToolError } from '../tools/types';
import { type PressReach, pressReach, type ScreenRef, screenWords } from './android/screen-tree';
import type { AndroidService } from './android/service';
import { captureToPng, stillSize } from './android/still';

export interface DeviceLooksOptions {
  readonly android: AndroidService;
  /** The dev server's terminal runs a command now (it is starting, or serving). */
  readonly serverWorking: (sessionId: string | null) => boolean;
  readonly emit: {
    (event: 'agentPointer', payload: DeviceAgentPointer): void;
    (event: 'agentRotate', payload: { threadId: string; dockTabId: string }): void;
  };
  readonly log: Logger;
  /** How much smaller than its own pixels the phone's page is drawn (`device.show`'s scale). */
  readonly shrinkOf?: (pageTabId: string) => number;
}

/** The keys an agent presses on a device, by the names it may give them. */
const KEYS: Readonly<Record<string, string>> = {
  back: ANDROID_KEYS.back,
  goback: ANDROID_KEYS.back,
  escape: ANDROID_KEYS.back,
  home: ANDROID_KEYS.home,
  gohome: ANDROID_KEYS.home,
  recents: ANDROID_KEYS.recents,
  appswitch: ANDROID_KEYS.recents,
  enter: 'Enter',
  backspace: 'Backspace',
  delete: 'Delete',
  tab: 'Tab',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
};

const NO_DEVICE =
  'The Device tab shows no Android device: none is running. The person starts one there; nothing is started for you.';

/** How long a refusal said before asking holds for the press it was said about. */
const REFUSAL_HOLD_MS = 60_000;

const noRef = (ref: string): string =>
  `There is no ${ref} in the latest reading of the device: read it again.`;

/** A press by reference that would not land on its control, in the words the page tools use. */
function reachLine(ref: string, at: ScreenRef, reach: PressReach): string | null {
  const named = at.name === '' ? ref : `${ref} “${at.name}”`;
  if (reach.kind === 'gone') {
    return `${named} is no longer where the latest reading saw it. Nothing was pressed: read the device again.`;
  }
  if (reach.kind === 'reaches') return null;
  const other = reach.by === '' ? 'another control with no words' : `“${reach.by}”`;
  if (reach.kind === 'under') {
    return `${named} takes no press itself: a press at its middle would reach ${other} beneath it. Nothing was pressed: press a control inside it, or scroll it.`;
  }
  return `${named} is covered by ${other} where it would be pressed. Nothing was pressed: close what covers it, then read the device again.`;
}

export class DeviceLooks implements PanelDevices {
  readonly #o: DeviceLooksOptions;
  /** Per thread and Device tab: the references of its latest reading. */
  readonly #refs = new Map<string, ReadonlyMap<string, ScreenRef>>();
  /**
   * Refusals said before the person was asked (`screenPress`), per thread, tab and reference:
   * each press let through without a card (`left` of them) is refused with its line, whatever
   * the screen is by then. A reading in between changes nothing: they were never allowed.
   */
  readonly #refused = new Map<
    string,
    { readonly line: string; readonly until: number; readonly left: number }
  >();

  constructor(options: DeviceLooksOptions) {
    this.#o = options;
  }

  shrink(pageTabId: string): number {
    return this.#o.shrinkOf?.(pageTabId) ?? 1;
  }

  async now(device: PanelDevice): Promise<{ what: string; state: string | null }> {
    if (device.source === 'web') {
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
    // Nothing shown and nothing starting: said without asking the bridge (asking starts it).
    if (device.serial === null && device.want === null)
      return { what: '"Android"', state: NO_DEVICE };
    const { android } = this.#o;
    const status = await android.status();
    if (device.serial === null) {
      const starting =
        device.want === null
          ? undefined
          : status.starting.find((item) => item.name === device.want && item.phase !== 'failed');
      if (starting === undefined) return { what: '"Android"', state: NO_DEVICE };
      return {
        what: `"Android emulator ${starting.label}"`,
        state: `The Device tab is starting the Android emulator ${starting.label}: ask again in a moment. Nothing else is started for you.`,
      };
    }
    const running = status.running.find((item) => item.serial === device.serial);
    if (running === undefined || running.state !== 'device') {
      return {
        what: `"Android ${running?.label ?? device.serial}"`,
        state:
          running === undefined
            ? `The Android device ${device.serial} is stopped. The person starts it in the Device tab; nothing is started for you.`
            : `The Android device ${running.label} is not ready (${running.state}).`,
      };
    }
    const screen = await android.shownScreen(running.serial);
    const kind = running.kind === 'emulator' ? 'Android emulator' : 'Android phone';
    const what = `"${kind} ${running.label}" ${screen.width}×${screen.height} ${
      screen.side ? 'landscape' : 'portrait'
    }`;
    const bundling = android.bundlingSince(running.serial);
    return {
      what,
      state:
        bundling === null
          ? null
          : `The device is waiting for the project's bundle (${Math.round(
              (Date.now() - bundling) / 1000,
            )} s so far): ask again in a moment.`,
    };
  }

  async read(
    threadId: string,
    id: string,
    device: PanelDevice,
    query: string | null,
  ): Promise<string> {
    const serial = this.#serial(device);
    this.#point(threadId, device, 'read', null);
    const [xml, screen] = await Promise.all([
      this.#o.android.viewTree(serial),
      this.#o.android.shownScreen(serial),
    ]);
    if (xml === null) {
      return 'The device’s screen could not be read just now (it was changing): read it again.';
    }
    const words = screenWords(xml, screen);
    this.#refs.set(`${threadId}|${id}`, words.refs);
    const wanted = query?.toLowerCase() ?? null;
    const lines =
      wanted === null
        ? words.lines
        : words.lines.filter((line) => line.toLowerCase().includes(wanted));
    const head = `Device screen ${screen.width}×${screen.height} ${
      screen.side ? 'landscape' : 'portrait'
    }${words.app === null ? '' : `, app ${words.app}`}.`;
    const body =
      lines.length > 0
        ? lines
        : [
            wanted === null
              ? '(nothing on the screen says anything)'
              : `Nothing on the screen says "${query}".`,
          ];
    const more = words.more > 0 ? [`… ${words.more} more lines left out.`] : [];
    return [head, ...body, ...more].join('\n');
  }

  async picture(
    threadId: string,
    id: string,
    device: PanelDevice,
  ): Promise<{ text: string; png: string }> {
    const serial = this.#serial(device);
    const raw = await this.#o.android.still(serial);
    const made = raw === null ? null : captureToPng(raw);
    if (made === null) throw new ToolError('The device’s screen could not be pictured just now.');
    const words = await this.read(threadId, id, device, null);
    return {
      text: `A picture of the device's screen, ${made.width}×${made.height} (the screen is ${made.screen.width}×${made.screen.height}); click x and y are points of this picture.\n${words}`,
      png: made.png.toString('base64'),
    };
  }

  async act(threadId: string, id: string, device: PanelDevice, act: DeviceAct): Promise<string> {
    if (act.kind === 'rotate' && device.source === 'web') {
      this.#o.emit('agentRotate', { threadId, dockTabId: device.dockTabId });
      return `The drawn phone is turned ${device.orientation === 'portrait' ? 'on its side' : 'upright'}.`;
    }
    const { android } = this.#o;
    const serial = this.#serial(device);
    switch (act.kind) {
      case 'press': {
        if (act.ref !== null) this.#refusedAhead(threadId, id, act.ref);
        const at = await this.#pointOf(threadId, id, serial, act);
        if (act.ref !== null) await this.#reaches(threadId, id, serial, act.ref);
        this.#point(threadId, device, 'click', at.share);
        await android.tap(serial, at.x, at.y);
        return `Pressed ${act.ref ?? `the point ${act.x},${act.y} of the picture`} on the device.`;
      }
      case 'type': {
        if (act.ref !== null) {
          this.#refusedAhead(threadId, id, act.ref);
          const at = await this.#pointOf(threadId, id, serial, { ref: act.ref, x: null, y: null });
          await this.#reaches(threadId, id, serial, act.ref);
          this.#point(threadId, device, 'type', at.share);
          await android.tap(serial, at.x, at.y);
        } else this.#point(threadId, device, 'type', null);
        await android.key(serial, undefined, act.text);
        return `Typed ${[...act.text].length} characters on the device.`;
      }
      case 'key': {
        const key = KEYS[act.key.replace(/[\s_-]/g, '').toLowerCase()];
        if (key === undefined) {
          throw new ToolError(
            'A device takes these keys: Back, Home, Recents, Enter, Backspace, Delete, Tab and the arrows.',
          );
        }
        this.#point(threadId, device, 'key', null);
        await android.key(serial, key, undefined);
        return `Pressed ${act.key} on the device.`;
      }
      case 'scroll': {
        const screen = await android.shownScreen(serial);
        const mid = { x: screen.width / 2, y: screen.height / 2 };
        const dx = act.direction === 'left' ? -1 : act.direction === 'right' ? 1 : 0;
        const dy = act.direction === 'up' ? -1 : act.direction === 'down' ? 1 : 0;
        // The finger moves against the way the content goes: down shows what is below.
        const reach = { x: screen.width * 0.3, y: screen.height * 0.3 };
        const from = { x: mid.x + dx * reach.x, y: mid.y + dy * reach.y };
        const to = { x: mid.x - dx * reach.x, y: mid.y - dy * reach.y };
        this.#point(threadId, device, 'scroll', {
          x: from.x / screen.width,
          y: from.y / screen.height,
        });
        await android.swipe(serial, from, to, 300);
        return `Scrolled the device's screen ${act.direction}.`;
      }
      case 'rotate': {
        try {
          await android.rotate(serial);
        } catch {
          throw new ToolError('Only an emulator is turned from here; a phone is turned by hand.');
        }
        return 'The emulator is turned a quarter.';
      }
    }
  }

  async screenPress(
    threadId: string,
    id: string,
    device: PanelDevice,
    ref: string,
  ): Promise<string | null> {
    if (device.source !== 'android' || device.serial === null) return null;
    const at = this.#refs.get(`${threadId}|${id}`)?.get(ref);
    const line =
      at === undefined
        ? noRef(ref)
        : await this.#o.android
            .viewTree(device.serial)
            .then((xml) => (xml === null ? null : reachLine(ref, at, pressReach(xml, at))));
    if (line === null) return null;
    const key = `${threadId}|${id}|${ref}`;
    const held = this.#refused.get(key);
    const left = held !== undefined && held.until > Date.now() ? held.left + 1 : 1;
    this.#refused.set(key, { line, until: Date.now() + REFUSAL_HOLD_MS, left });
    return line;
  }

  /** A refusal said about this press before the person was asked: it holds, whatever is shown. */
  #refusedAhead(threadId: string, id: string, ref: string): void {
    const key = `${threadId}|${id}|${ref}`;
    const said = this.#refused.get(key);
    if (said === undefined) return;
    if (said.until <= Date.now() || said.left <= 1) this.#refused.delete(key);
    else this.#refused.set(key, { ...said, left: said.left - 1 });
    if (said.until > Date.now()) throw new ToolError(said.line);
  }

  /**
   * Refuses a press by reference that a fresh tree shows would not land on its control (covered,
   * or gone). Nothing is pressed then.
   */
  async #reaches(threadId: string, id: string, serial: string, ref: string): Promise<void> {
    const at = this.#refs.get(`${threadId}|${id}`)?.get(ref);
    if (at === undefined) return;
    const xml =
      (await this.#o.android.viewTree(serial)) ?? (await this.#o.android.viewTree(serial));
    if (xml === null) {
      throw new ToolError(
        'The device’s screen could not be read just now to check where the press lands. Nothing was pressed: try again.',
      );
    }
    const line = reachLine(ref, at, pressReach(xml, at));
    if (line !== null) throw new ToolError(line);
  }

  #serial(device: PanelDevice): string {
    if (device.serial === null) throw new ToolError(NO_DEVICE);
    return device.serial;
  }

  /** Where a press lands, in the screen's pixels, and as a share of the screen for the pointer. */
  async #pointOf(
    threadId: string,
    id: string,
    serial: string,
    at: { readonly ref: string | null; readonly x: number | null; readonly y: number | null },
  ): Promise<{ x: number; y: number; share: { x: number; y: number } }> {
    const screen = await this.#o.android.shownScreen(serial);
    let x: number;
    let y: number;
    if (at.ref !== null) {
      const found = this.#refs.get(`${threadId}|${id}`)?.get(at.ref);
      if (found === undefined) throw new ToolError(noRef(at.ref));
      x = found.x;
      y = found.y;
    } else if (at.x !== null && at.y !== null) {
      // A point of the picture `picture` gives: the same size for the same screen.
      const size = stillSize(screen.width, screen.height);
      x = Math.round((at.x * screen.width) / size.width);
      y = Math.round((at.y * screen.height) / size.height);
    } else {
      throw new ToolError('Name what to press: a reference from read, or x and y of the picture.');
    }
    if (x < 0 || y < 0 || x >= screen.width || y >= screen.height) {
      throw new ToolError('That point is off the screen.');
    }
    return { x, y, share: { x: x / screen.width, y: y / screen.height } };
  }

  #point(
    threadId: string,
    device: PanelDevice,
    kind: DeviceAgentPointer['kind'],
    share: { x: number; y: number } | null,
  ): void {
    this.#o.emit('agentPointer', {
      threadId,
      dockTabId: device.dockTabId,
      kind,
      x: share?.x ?? null,
      y: share?.y ?? null,
    });
  }
}
