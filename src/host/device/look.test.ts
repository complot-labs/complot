import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AndroidStatus } from '../../shared/android';
import type { DeviceAgentPointer } from '../../shared/device';
import type { PanelDevice } from '../browser/service';
import type { AndroidService } from './android/service';
import { DeviceLooks } from './look';

const DEVICE: PanelDevice = {
  dockTabId: 'd1',
  source: 'android',
  model: '',
  orientation: 'portrait',
  pageTabId: null,
  serial: 'emulator-5554',
  want: null,
  sessionId: 't1',
};

const RUNNING: AndroidStatus = {
  sdk: null,
  running: [
    {
      serial: 'emulator-5554',
      name: 'Pixel_9',
      label: 'Pixel 9',
      kind: 'emulator',
      state: 'device',
      startedHere: true,
    },
  ],
  starting: [],
  stopped: [],
};

const TREE = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" package="host.exp.exponent" bounds="[0,0][1080,2400]"><node class="android.widget.TextView" text="Pressed 0 times" bounds="[380,1200][700,1250]" /><node class="android.view.ViewGroup" content-desc="Count" clickable="true" bounds="[440,1300][640,1400]"><node class="android.widget.TextView" text="Count" bounds="[480,1320][600,1380]" /></node></node></hierarchy>`;

/** A tree the emulator dumped (`android/fixtures`). */
const real = (name: string): string =>
  readFileSync(join(import.meta.dirname, 'android', 'fixtures', `${name}.xml`), 'utf8');

function looksOver(status: AndroidStatus = RUNNING) {
  const android = {
    status: vi.fn(async () => status),
    shownScreen: vi.fn(async () => ({ width: 1080, height: 2400, side: false })),
    bundlingSince: vi.fn(() => null as number | null),
    viewTree: vi.fn(async (): Promise<string | null> => TREE),
    still: vi.fn(async () => null),
    tap: vi.fn(async () => undefined),
    swipe: vi.fn(async () => undefined),
    key: vi.fn(async () => undefined),
    rotate: vi.fn(async () => undefined),
  };
  const events: [string, unknown][] = [];
  const looks = new DeviceLooks({
    android: android as unknown as AndroidService,
    serverWorking: (id) => id === 'working',
    emit: ((event: string, payload: unknown) => events.push([event, payload])) as never,
    log: { info() {}, warn() {}, error() {}, debug() {}, child: () => null } as never,
  });
  return { looks, android, events };
}

describe('the Device tab, as a Code thread’s agent sees it', () => {
  it('says what the device is, and a stopped, starting or bundling device in one line', async () => {
    const { looks, android } = looksOver();
    expect(await looks.now(DEVICE)).toEqual({
      what: '"Android emulator Pixel 9" 1080×2400 portrait',
      state: null,
    });
    android.bundlingSince.mockReturnValue(Date.now() - 5000);
    expect((await looks.now(DEVICE)).state).toMatch(/waiting for the project's bundle \(5 s/);
    const stopped = looksOver({ ...RUNNING, running: [] });
    expect((await stopped.looks.now(DEVICE)).state).toMatch(/emulator-5554 is stopped/);
    // Nothing shown and nothing starting: the bridge is not even asked.
    const none = looksOver();
    expect((await none.looks.now({ ...DEVICE, serial: null })).state).toMatch(/none is running/);
    expect(none.android.status).not.toHaveBeenCalled();
    const web = await none.looks.now({
      ...DEVICE,
      source: 'web',
      model: 'pixel-10',
      sessionId: 'working',
    });
    expect(web.what).toMatch(/web build on a drawn Pixel 10/);
    expect(web.state).toMatch(/starting the dev server/);
  });

  it('reads the screen in words, then presses a control by its reference where it is', async () => {
    const { looks, android, events } = looksOver();
    const words = await looks.read('a', 'device', DEVICE, null);
    expect(words).toBe(
      'Device screen 1080×2400 portrait, app host.exp.exponent.\n- text "Pressed 0 times"\n- button "Count" [d1]',
    );
    expect(
      await looks.act('a', 'device', DEVICE, { kind: 'press', ref: 'd1', x: null, y: null }),
    ).toBe('Pressed d1 on the device.');
    expect(android.tap).toHaveBeenCalledWith('emulator-5554', 540, 1350);
    const pointer = events.at(-1)?.[1] as DeviceAgentPointer;
    expect(pointer).toMatchObject({ threadId: 'a', dockTabId: 'd1', kind: 'click' });
    expect(pointer.x).toBeCloseTo(0.5);
    // Another thread's reading is not this one's.
    await expect(
      looks.act('b', 'device', DEVICE, { kind: 'press', ref: 'd1', x: null, y: null }),
    ).rejects.toThrow(/no d1 in the latest reading/);
  });

  it('presses a point of the picture on the screen it pictures, and keeps to the screen', async () => {
    const { looks, android } = looksOver();
    // The picture of a 1080×2400 screen is 576×1280.
    await looks.act('a', 'device', DEVICE, { kind: 'press', ref: null, x: 288, y: 640 });
    expect(android.tap).toHaveBeenCalledWith('emulator-5554', 540, 1200);
    await expect(
      looks.act('a', 'device', DEVICE, { kind: 'press', ref: null, x: 900, y: 640 }),
    ).rejects.toThrow(/off the screen/);
  });

  it('never presses a control another one covers: refused before the person is asked, and held', async () => {
    const { looks, android } = looksOver();
    android.shownScreen.mockResolvedValue({ width: 1080, height: 2424, side: false });
    android.viewTree.mockResolvedValue(real('menu-over-app'));
    const words = await looks.read('a', 'device', DEVICE, null);
    const count = /button "Count" \[(d\d+)\] \(covered\)/.exec(words)?.[1] ?? '';
    expect(count).not.toBe('');
    const press = { kind: 'press', ref: count, x: null, y: null } as const;
    // Asked for with no card first: the line says what covers it.
    const line = await looks.screenPress('a', 'device', DEVICE, count);
    expect(line).toBe(
      `${count} “Count” is covered by “Reload” where it would be pressed. Nothing was pressed: close what covers it, then read the device again.`,
    );
    // The press let through without a card is refused, even once the menu is gone.
    android.viewTree.mockResolvedValue(real('app'));
    await expect(looks.act('a', 'device', DEVICE, press)).rejects.toThrow(line ?? '');
    expect(android.tap).not.toHaveBeenCalled();
    // Pressed without asking first (a mode that does not ask): a fresh tree decides.
    android.viewTree.mockResolvedValue(real('menu-over-app'));
    await expect(looks.act('a', 'device', DEVICE, press)).rejects.toThrow(/covered by “Reload”/);
    expect(android.tap).not.toHaveBeenCalled();
    // A reference the reading never gave is refused before asking too.
    expect(await looks.screenPress('a', 'device', DEVICE, 'd99')).toMatch(/There is no d99/);
    await expect(
      looks.act('a', 'device', DEVICE, { kind: 'press', ref: 'd99', x: null, y: null }),
    ).rejects.toThrow(/There is no d99/);
    // A point of the picture is the agent's own aim: pressed where it says.
    await looks.act('a', 'device', DEVICE, { kind: 'press', ref: null, x: 288, y: 640 });
    expect(android.tap).toHaveBeenCalledTimes(1);
  });

  it('holds a refusal said before asking however late the press comes', async () => {
    const { looks, android } = looksOver();
    android.shownScreen.mockResolvedValue({ width: 1080, height: 2424, side: false });
    android.viewTree.mockResolvedValue(real('menu-over-app'));
    const words = await looks.read('a', 'device', DEVICE, null);
    const count = /button "Count" \[(d\d+)\] \(covered\)/.exec(words)?.[1] ?? '';
    const press = { kind: 'press', ref: count, x: null, y: null } as const;
    const line = await looks.screenPress('a', 'device', DEVICE, count);
    expect(line).toMatch(/covered by “Reload”/);
    // The menu is closed and an hour goes by (the computer slept) before the call comes.
    android.viewTree.mockResolvedValue(real('app'));
    const later = Date.now() + 3_600_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      await expect(looks.act('a', 'device', DEVICE, press)).rejects.toThrow(line ?? '');
      expect(android.tap).not.toHaveBeenCalled();
      // Said once, used once: after that the screen as it is decides. The control has moved
      // since that reading, so a new reading gives the reference to press.
      await expect(looks.act('a', 'device', DEVICE, press)).rejects.toThrow(/no longer where/);
      expect(android.tap).not.toHaveBeenCalled();
      const again = await looks.read('a', 'device', DEVICE, null);
      const fresh = /button "Count" \[(d\d+)\]/.exec(again)?.[1] ?? '';
      expect(
        await looks.act('a', 'device', DEVICE, { kind: 'press', ref: fresh, x: null, y: null }),
      ).toBe(`Pressed ${fresh} on the device.`);
      expect(android.tap).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('presses a control on the plain screen, under full-screen layers that take no presses', async () => {
    const { looks, android } = looksOver();
    android.shownScreen.mockResolvedValue({ width: 1080, height: 2424, side: false });
    android.viewTree.mockResolvedValue(real('app'));
    const words = await looks.read('a', 'device', DEVICE, null);
    const count = /button "Count" \[(d\d+)\]/.exec(words)?.[1] ?? '';
    expect(await looks.screenPress('a', 'device', DEVICE, count)).toBe(null);
    expect(
      await looks.act('a', 'device', DEVICE, { kind: 'press', ref: count, x: null, y: null }),
    ).toBe(`Pressed ${count} on the device.`);
    // The middle of Count, [364,465][717,620] in the dump.
    expect(android.tap).toHaveBeenCalledWith('emulator-5554', 541, 543);
  });

  it('types without repeating the text, presses keys by their names, turns only what turns', async () => {
    const { looks, android, events } = looksOver();
    expect(await looks.act('a', 'device', DEVICE, { kind: 'type', text: 'hola', ref: null })).toBe(
      'Typed 4 characters on the device.',
    );
    expect(android.key).toHaveBeenCalledWith('emulator-5554', undefined, 'hola');
    await looks.act('a', 'device', DEVICE, { kind: 'key', key: 'Back' });
    expect(android.key).toHaveBeenCalledWith('emulator-5554', 'GoBack', undefined);
    await expect(looks.act('a', 'device', DEVICE, { kind: 'key', key: 'F13' })).rejects.toThrow(
      /Back, Home/,
    );
    await looks.act('a', 'device', DEVICE, { kind: 'rotate' });
    expect(android.rotate).toHaveBeenCalledWith('emulator-5554');
    await looks.act('a', 'device', { ...DEVICE, source: 'web' }, { kind: 'rotate' });
    expect(events.at(-1)).toEqual(['agentRotate', { threadId: 'a', dockTabId: 'd1' }]);
  });
});
