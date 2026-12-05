import { Menu, nativeImage, Tray } from 'electron';
import { PRODUCT_NAME } from './paths';

export interface TrayOptions {
  readonly icon: string;
  readonly labels: () => { readonly open: string; readonly quit: string };
  readonly onOpen: () => void;
  readonly onQuit: () => void;
}

export interface AppTray {
  /** Rebuilds the menu, e.g. after the language changed. */
  refresh(): void;
  destroy(): void;
}

/** Tray icon: left click opens the window; the menu has Open and Quit. */
export function createTray(options: TrayOptions): AppTray {
  const tray = new Tray(nativeImage.createFromPath(options.icon));
  tray.setToolTip(PRODUCT_NAME);
  tray.on('click', options.onOpen);
  const refresh = (): void => {
    const labels = options.labels();
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: labels.open, click: options.onOpen },
        { type: 'separator' },
        { label: labels.quit, click: options.onQuit },
      ]),
    );
  };
  refresh();
  return { refresh, destroy: () => tray.destroy() };
}
