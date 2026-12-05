/**
 * What the installable app will use on a person's computer, and the names it
 * must never use: those of the earlier program also called Complot, which can
 * be installed on the same computer. Pure, so it is tested on its own.
 */

/** The earlier program's names. Nothing this build installs, writes or registers may use them. */
export const RESERVED = {
  executables: ['complot.exe'],
  /** Folders, and every folder whose name starts with one marked `*`. */
  folders: [
    '%LOCALAPPDATA%\\Complot',
    '%APPDATA%\\Complot',
    '%APPDATA%\\dev.complot.app',
    '%LOCALAPPDATA%\\dev.complot.app*',
    '%LOCALAPPDATA%\\app.complot.desktop',
  ],
  shortcuts: ['$SMPROGRAMS\\Complot.lnk', '$DESKTOP\\Complot.lnk'],
  uninstallKeys: ['Complot'],
  appIds: ['dev.complot.app', 'app.complot.desktop'],
} as const;

/** `key=value` lines, as the installer's compiler writes them (a key may repeat). */
export function parseIdentity(text: string): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const at = line.indexOf('=');
    if (line === '' || at <= 0) continue;
    const key = line.slice(0, at);
    values.set(key, [...(values.get(key) ?? []), line.slice(at + 1)]);
  }
  return values;
}

/** Installer variables and environment names to one spelling, lower case, no trailing slash. */
export function normalizePath(path: string): string {
  return path
    .replaceAll('/', '\\')
    .replace(/^\$LOCALAPPDATA(?=\\|$)/i, '%LOCALAPPDATA%')
    .replace(/^\$APPDATA(?=\\|$)/i, '%APPDATA%')
    .replace(/\\+$/, '')
    .toLowerCase();
}

/** The reserved folder a path is, or sits in; `null` when it touches none. */
export function reservedFolder(path: string): string | null {
  const mine = normalizePath(path);
  for (const folder of RESERVED.folders) {
    const prefix = folder.endsWith('*');
    const theirs = normalizePath(prefix ? folder.slice(0, -1) : folder);
    // Theirs, or inside theirs (with `*`: any folder whose name starts so, and inside it).
    if (prefix ? mine.startsWith(theirs) : mine === theirs || mine.startsWith(`${theirs}\\`)) {
      return folder;
    }
    // A folder of ours that holds theirs would be removed with it.
    if (theirs.startsWith(`${mine}\\`)) return folder;
  }
  return null;
}

export function reservedShortcut(path: string): string | null {
  const mine = normalizePath(path);
  return RESERVED.shortcuts.find((shortcut) => normalizePath(shortcut) === mine) ?? null;
}

export function reservedExecutable(name: string): string | null {
  const mine = name.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return RESERVED.executables.find((exe) => exe === mine) ?? null;
}

export function reservedUninstallKey(key: string): string | null {
  const mine = key.split('\\').pop()?.toLowerCase() ?? '';
  return RESERVED.uninstallKeys.find((name) => name.toLowerCase() === mine) ?? null;
}

export function reservedAppId(id: string): string | null {
  return RESERVED.appIds.find((theirs) => theirs.toLowerCase() === id.toLowerCase()) ?? null;
}
