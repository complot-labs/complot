import { Menu, type MenuItemConstructorOptions, nativeImage, nativeTheme, Tray } from 'electron';
import { PRODUCT_NAME } from './paths';

/** The tray glyph for each taskbar theme, plain and with its disc lit for attention. */
export interface TrayIcons {
  readonly onDark: string;
  readonly onLight: string;
  readonly onDarkAttention: string;
  readonly onLightAttention: string;
}

export interface TrayOptions {
  /** Used when `icons` is not given. */
  readonly icon: string;
  readonly icons?: TrayIcons;
  readonly labels: () => { readonly open: string; readonly quit: string };
  readonly onOpen: () => void;
  readonly onQuit: () => void;
  /**
   * Lets a scripted run read the menu's rows, press one and open the menu at a place on the
   * screen (`globalThis.__complotTray`). Never in the packaged app.
   */
  readonly testHook?: boolean;
}

/** What a scripted run can do with the tray, when `testHook` is on. */
export interface TrayTestHook {
  rows(): { readonly label: string; readonly kind: string; readonly enabled: boolean }[];
  press(label: string): boolean;
  popUp(at?: { readonly x: number; readonly y: number }): void;
  close(): void;
  tooltip(): string;
}

declare global {
  var __complotTray: TrayTestHook | undefined;
}

/** What is working and what waits for the person, shown above Open and Quit. */
export interface TrayView {
  /** Lights the glyph's disc: something needs the person. */
  readonly attention: boolean;
  /** After the product name in the tooltip: "3 working · 1 needs you". Empty: the name alone. */
  readonly summary: string;
  /** Groups of entries, each with a heading; a click opens the entry. */
  readonly groups: readonly {
    readonly label: string;
    readonly entries: readonly { readonly label: string; readonly open: () => void }[];
    /** "2 more", when the group was cut short. */
    readonly more: string | null;
  }[];
}

export interface AppTray {
  /** Rebuilds the menu, e.g. after the language changed. */
  refresh(): void;
  /** Shows what is working and what needs the person. */
  show(view: TrayView): void;
  destroy(): void;
}

const EMPTY: TrayView = { attention: false, summary: '', groups: [] };

/** Menu labels treat `&` as an accelerator; a title must show it as written. */
function plain(text: string): string {
  return text.replaceAll('&', '&&');
}

/** Tray icon: left click opens the window; the menu lists what is going on, then Open and Quit. */
export function createTray(options: TrayOptions): AppTray {
  let view = EMPTY;
  const image = (): string => {
    const icons = options.icons;
    if (icons === undefined) return options.icon;
    const dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI;
    if (view.attention) return dark ? icons.onDarkAttention : icons.onLightAttention;
    return dark ? icons.onDark : icons.onLight;
  };
  let shownImage = image();
  const tray = new Tray(nativeImage.createFromPath(shownImage));
  tray.on('click', options.onOpen);
  let menu: Menu | null = null;
  let tooltip = '';
  if (options.testHook === true) {
    globalThis.__complotTray = {
      rows: () =>
        (menu?.items ?? []).map((item) => ({
          label: item.label,
          kind: item.type,
          enabled: item.enabled,
        })),
      press: (label) => {
        const item = menu?.items.find((entry) => entry.label === label && entry.enabled);
        if (item === undefined) return false;
        item.click();
        return true;
      },
      popUp: (at) => {
        if (menu !== null) tray.popUpContextMenu(menu, at);
      },
      close: () => tray.closeContextMenu(),
      tooltip: () => tooltip,
    };
  }

  const refresh = (): void => {
    const labels = options.labels();
    const items: MenuItemConstructorOptions[] = [];
    for (const group of view.groups) {
      if (group.entries.length === 0) continue;
      items.push({ label: plain(group.label), enabled: false });
      for (const entry of group.entries) {
        items.push({ label: plain(entry.label), click: entry.open });
      }
      if (group.more !== null) items.push({ label: plain(group.more), enabled: false });
      items.push({ type: 'separator' });
    }
    items.push(
      { label: labels.open, click: options.onOpen },
      { type: 'separator' },
      { label: labels.quit, click: options.onQuit },
    );
    menu = Menu.buildFromTemplate(items);
    tray.setContextMenu(menu);
    tooltip = view.summary === '' ? PRODUCT_NAME : `${PRODUCT_NAME} · ${view.summary}`;
    tray.setToolTip(tooltip);
    const next = image();
    if (next !== shownImage) {
      shownImage = next;
      tray.setImage(nativeImage.createFromPath(next));
    }
  };

  // The taskbar's own theme picks the glyph (it can differ from the app's).
  const onTheme = (): void => refresh();
  if (options.icons !== undefined) nativeTheme.on('updated', onTheme);
  refresh();
  return {
    refresh,
    show: (next) => {
      view = next;
      refresh();
    },
    destroy: () => {
      nativeTheme.removeListener('updated', onTheme);
      if (options.testHook === true) globalThis.__complotTray = undefined;
      tray.destroy();
    },
  };
}
