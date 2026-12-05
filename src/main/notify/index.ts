/**
 * Main's part of notifications: the desktop notification, the taskbar badge
 * and its one flash, and the tray's view of what is working and what waits.
 * The host decides (`notify.shown`, `notify.attentionChanged`); main only
 * shows. A click focuses the window and tells the host, which tells the
 * window what to open.
 *
 * With `COMPLOT_TEST_NOTIFY=record` (never in a packaged build) nothing reaches
 * the screen: what would be shown is kept on `globalThis.__complotNotify`, for
 * tests to read with `app.evaluate`.
 */
import { type BrowserWindow, Notification, nativeImage, nativeTheme } from 'electron';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import type { Language } from '../../shared/i18n';
import type { Attention, AttentionEntry, NotifyTarget, Shown } from '../../shared/notify';
import { targetKey } from '../../shared/notify';
import type { RpcClient } from '../../shared/rpc/client';
import type { SettingsMirror } from '../settings-mirror';
import type { AppTray, TrayView } from '../tray';
import { drawBadge } from './badge';
import { notifyMainStrings } from './strings';

/** The tray lists at most this many of each group. */
const LISTED = 8;
/** One flash: long enough to catch the eye once, short enough not to blink on. */
const FLASH_MS = 1600;

export interface MainNotifyOptions {
  readonly client: RpcClient<Contract>;
  readonly window: () => BrowserWindow | undefined;
  /** Brings the window to the front. */
  readonly show: () => void;
  readonly tray: AppTray;
  /** The app icon, shown in the desktop notification. */
  readonly icon: string;
  readonly settings: SettingsMirror;
  readonly log: Logger;
  /** Keep instead of show (tests). */
  readonly record: boolean;
}

/** What a test reads back when nothing may reach the screen. */
export interface NotifyRecord {
  readonly shown: Shown[];
  readonly badges: { readonly count: number; readonly description: string }[];
  flashes: number;
  tray: { readonly attention: boolean; readonly summary: string; readonly entries: string[] };
}

declare global {
  var __complotNotify: NotifyRecord | undefined;
}

export interface MainNotify {
  stop(): void;
}

export function startMainNotify(options: MainNotifyOptions): MainNotify {
  const { client, log } = options;
  const words = () => notifyMainStrings[options.settings.get('general.language') as Language];
  const open = new Map<string, Notification>();
  let attention: Attention = { working: [], needsYou: [] };
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let badgeShown = -1;
  let stopped = false;

  const record: NotifyRecord | null = options.record
    ? {
        shown: [],
        badges: [],
        flashes: 0,
        tray: { attention: false, summary: '', entries: [] },
      }
    : null;
  if (record !== null) globalThis.__complotNotify = record;

  const opened = (target: NotifyTarget | null): void => {
    options.show();
    if (target === null) return;
    client.call('notify.opened', { target }).catch((error: unknown) => {
      log.warn('could not open what a notification was about', { error });
    });
  };

  // ------------------------------------------------------------- desktop

  const desktop = (shown: Shown): void => {
    if (record !== null) {
      record.shown.push(shown);
      if (record.shown.length > 100) record.shown.shift();
      return;
    }
    if (!Notification.isSupported()) return;
    const key = targetKey(shown.target);
    // One per target: the newer replaces the older.
    open.get(key)?.close();
    const notification = new Notification({
      title: shown.title,
      body: shown.body,
      icon: options.icon,
      // The window plays the app's own sound when the person wants one.
      silent: true,
    });
    notification.on('click', () => {
      open.delete(key);
      opened(shown.target);
    });
    notification.on('close', () => {
      if (open.get(key) === notification) open.delete(key);
    });
    open.set(key, notification);
    notification.show();
  };

  const flash = (): void => {
    const win = options.window();
    if (win === undefined || win.isDestroyed()) return;
    // A window minimized from code can still report the focus.
    if (win.isFocused() && win.isVisible() && !win.isMinimized()) return;
    if (record !== null) {
      record.flashes++;
      return;
    }
    if (flashTimer !== null) clearTimeout(flashTimer);
    win.flashFrame(true);
    flashTimer = setTimeout(() => {
      flashTimer = null;
      if (!win.isDestroyed()) win.flashFrame(false);
    }, FLASH_MS);
  };

  // ------------------------------------------------------------- badge, tray

  const badge = (): void => {
    const win = options.window();
    if (win === undefined || win.isDestroyed()) return;
    const count = options.settings.get('notify.taskbar') ? attention.needsYou.length : 0;
    if (count === badgeShown) return;
    badgeShown = count;
    const description = count === 0 ? '' : words().badge(count);
    if (record !== null) {
      record.badges.push({ count, description });
      return;
    }
    if (count === 0) {
      win.setOverlayIcon(null, '');
      return;
    }
    const tone = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'dark' : 'light';
    const image = nativeImage.createFromBitmap(drawBadge(count, 16, tone), {
      width: 16,
      height: 16,
      scaleFactor: 1,
    });
    image.addRepresentation({
      scaleFactor: 2,
      width: 32,
      height: 32,
      buffer: drawBadge(count, 32, tone),
    });
    win.setOverlayIcon(image, description);
  };

  const trayView = (): TrayView => {
    const s = words();
    const group = (label: string, entries: readonly AttentionEntry[]) => ({
      label,
      entries: entries.slice(0, LISTED).map((entry) => ({
        label: entry.label,
        open: () => opened(entry.target),
      })),
      more: entries.length > LISTED ? s.more(entries.length - LISTED) : null,
    });
    const parts: string[] = [];
    if (attention.working.length > 0) parts.push(s.summaryWorking(attention.working.length));
    if (attention.needsYou.length > 0) parts.push(s.summaryNeedsYou(attention.needsYou.length));
    return {
      attention: attention.needsYou.length > 0,
      summary: parts.join(' · '),
      groups: [group(s.needsYou, attention.needsYou), group(s.working, attention.working)],
    };
  };

  const showAttention = (): void => {
    const view = trayView();
    if (record !== null) {
      record.tray = {
        attention: view.attention,
        summary: view.summary,
        entries: view.groups.flatMap((group) => group.entries.map((entry) => entry.label)),
      };
    }
    options.tray.show(view);
    badge();
  };

  const apply = (next: Attention): void => {
    if (stopped) return;
    attention = next;
    showAttention();
  };

  // ------------------------------------------------------------- wiring

  const offs = [
    client.on('notify.shown', (shown) => {
      if (stopped) return;
      if (shown.delivery === 'desktop') desktop(shown);
      if (shown.flash && options.settings.get('notify.taskbar')) flash();
    }),
    client.on('notify.attentionChanged', apply),
    client.onStatus((status) => {
      if (status !== 'connected') return;
      client
        .call('notify.attention')
        .then(apply)
        .catch((error: unknown) => log.warn('could not read what needs the person', { error }));
    }),
    options.settings.onChange((key) => {
      if (key === 'general.language') showAttention();
      if (key === 'notify.taskbar') badge();
    }),
  ];
  const onTheme = (): void => {
    badgeShown = -1;
    badge();
  };
  nativeTheme.on('updated', onTheme);

  return {
    stop: () => {
      stopped = true;
      for (const off of offs) off();
      nativeTheme.removeListener('updated', onTheme);
      if (flashTimer !== null) clearTimeout(flashTimer);
      for (const notification of open.values()) notification.close();
      open.clear();
    },
  };
}
