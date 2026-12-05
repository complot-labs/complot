import { describe, expect, it } from 'vitest';
import {
  normalizePath,
  parseIdentity,
  reservedAppId,
  reservedExecutable,
  reservedFolder,
  reservedShortcut,
  reservedUninstallKey,
} from './identity';

describe('the names the installable app must never use', () => {
  it('reads what the installer compiler writes', () => {
    const identity = parseIdentity(
      'appId=ai.complot.app\r\ndeleteAppData=$APPDATA\\a\r\ndeleteAppData=$APPDATA\\b\r\n\r\n',
    );
    expect(identity.get('appId')).toEqual(['ai.complot.app']);
    expect(identity.get('deleteAppData')).toEqual(['$APPDATA\\a', '$APPDATA\\b']);
  });

  it('spells installer variables like the environment', () => {
    expect(normalizePath('$LOCALAPPDATA\\Programs\\x\\')).toBe('%localappdata%\\programs\\x');
    expect(normalizePath('$APPDATA/ComplotDesktop')).toBe('%appdata%\\complotdesktop');
  });

  it('finds the earlier program’s folders, inside them, around them, and by prefix', () => {
    expect(reservedFolder('$LOCALAPPDATA\\Complot')).toBe('%LOCALAPPDATA%\\Complot');
    expect(reservedFolder('$LOCALAPPDATA\\complot\\updates')).toBe('%LOCALAPPDATA%\\Complot');
    expect(reservedFolder('%APPDATA%\\Complot')).toBe('%APPDATA%\\Complot');
    expect(reservedFolder('$APPDATA')).toBe('%APPDATA%\\Complot');
    expect(reservedFolder('$LOCALAPPDATA\\dev.complot.app.beta')).toBe(
      '%LOCALAPPDATA%\\dev.complot.app*',
    );
    expect(reservedFolder('$LOCALAPPDATA\\app.complot.desktop')).toBe(
      '%LOCALAPPDATA%\\app.complot.desktop',
    );
    // Ours.
    expect(reservedFolder('$LOCALAPPDATA\\Programs\\complot-desktop')).toBeNull();
    expect(reservedFolder('$APPDATA\\ComplotDesktop')).toBeNull();
    expect(reservedFolder('$LOCALAPPDATA\\ComplotDesktop\\speech-models')).toBeNull();
    expect(reservedFolder('$LOCALAPPDATA\\complot-desktop-updater\\installer.exe')).toBeNull();
  });

  it('finds the earlier program’s shortcuts, executable, uninstall entry and app id', () => {
    expect(reservedShortcut('$SMPROGRAMS\\complot.lnk')).toBe('$SMPROGRAMS\\Complot.lnk');
    expect(reservedShortcut('$DESKTOP\\Complot.lnk')).toBe('$DESKTOP\\Complot.lnk');
    expect(reservedShortcut('$SMPROGRAMS\\Complot\\Complot.lnk')).toBeNull();
    expect(reservedExecutable('Complot.exe')).toBe('complot.exe');
    expect(reservedExecutable('C:\\x\\ComplotDesktop.exe')).toBeNull();
    expect(
      reservedUninstallKey('Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Complot'),
    ).toBe('Complot');
    expect(
      reservedUninstallKey('Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\7f1c'),
    ).toBeNull();
    expect(reservedAppId('dev.complot.app')).toBe('dev.complot.app');
    expect(reservedAppId('ai.complot.app')).toBeNull();
  });
});
