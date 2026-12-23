import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { BrowserWindow, dialog, safeStorage, shell } from 'electron';
import { isRunnablePath } from '../shared/files';
import type { OsRequest, OsResult } from '../shared/host-control';
import { smaller } from './media';
import { quietTime } from './notify/quiet';

const MAX_VALUE = 1024 * 1024;
/** A small picture up to this is sent as it is drawn. */
const SHARP_BYTES = 48 * 1024;

export function isOsRequest(value: unknown): value is OsRequest {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'os' &&
    typeof v.id === 'number' &&
    (v.op === 'encrypt' ||
      v.op === 'decrypt' ||
      v.op === 'trash' ||
      v.op === 'reveal' ||
      v.op === 'open' ||
      v.op === 'quiet' ||
      v.op === 'pickFolder' ||
      v.op === 'terminal' ||
      v.op === 'pickSave' ||
      v.op === 'openUrl' ||
      v.op === 'small') &&
    typeof v.value === 'string' &&
    v.value.length <= MAX_VALUE
  );
}

/**
 * Answers a host domain's request for an OS service that only main can use:
 * the OS-protected store (async API), the recycle bin and the folder dialog.
 * Never logs values.
 */
export async function answerOsRequest(request: OsRequest): Promise<OsResult> {
  const done = (value: string | null): OsResult => ({
    type: 'osResult',
    id: request.id,
    ok: true,
    value,
    error: null,
  });
  try {
    switch (request.op) {
      case 'encrypt': {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) {
          throw new Error('Secure storage is not available');
        }
        return done((await safeStorage.encryptStringAsync(request.value)).toString('base64'));
      }
      case 'decrypt': {
        const { result } = await safeStorage.decryptStringAsync(
          Buffer.from(request.value, 'base64'),
        );
        return done(result);
      }
      case 'trash': {
        if (!isAbsolute(request.value))
          throw new Error('Only absolute paths can be moved to the recycle bin');
        await shell.trashItem(request.value);
        return done(null);
      }
      case 'reveal': {
        if (!isAbsolute(request.value)) throw new Error('Only absolute paths can be shown');
        shell.showItemInFolder(request.value);
        return done(null);
      }
      case 'open': {
        if (!isAbsolute(request.value)) throw new Error('Only absolute paths can be opened');
        if (isRunnablePath(request.value)) throw new Error('Programs are not opened this way');
        const failure = await shell.openPath(request.value);
        if (failure !== '') throw new Error(failure);
        return done(null);
      }
      case 'quiet':
        return done((await quietTime()) ? '1' : '0');
      case 'pickFolder': {
        const owner =
          BrowserWindow.getFocusedWindow() ??
          BrowserWindow.getAllWindows().find((win) => !win.isDestroyed() && win.isVisible());
        const options: Electron.OpenDialogOptions = {
          properties: ['openDirectory', 'createDirectory'],
        };
        const picked =
          owner === undefined
            ? await dialog.showOpenDialog(options)
            : await dialog.showOpenDialog(owner, options);
        return done(picked.canceled ? null : (picked.filePaths[0] ?? null));
      }
      case 'pickSave': {
        const owner =
          BrowserWindow.getFocusedWindow() ??
          BrowserWindow.getAllWindows().find((win) => !win.isDestroyed() && win.isVisible());
        // Only a name is suggested: the folder is the person's to choose.
        const name = request.value.replace(/[\\/:*?"<>|]/g, '_').slice(0, 200);
        const options: Electron.SaveDialogOptions = { defaultPath: name };
        const picked =
          owner === undefined
            ? await dialog.showSaveDialog(options)
            : await dialog.showSaveDialog(owner, options);
        return done(picked.canceled || picked.filePath === '' ? null : (picked.filePath ?? null));
      }
      case 'openUrl': {
        // Only a web address: never a file, a program or another scheme. Plain http only on this computer.
        const url = new URL(request.value);
        const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
          throw new Error('Only https addresses open in the browser');
        }
        await shell.openExternal(url.href);
        return done(null);
      }
      case 'small': {
        const { path, width } = JSON.parse(request.value) as { path: string; width: number };
        if (!isAbsolute(path) || !Number.isInteger(width) || width < 16 || width > 2048) {
          throw new Error('Not a picture to make small');
        }
        const image = await smaller(path, width);
        if (image === null) return done(null);
        // Drawings stay sharp and keep what is clear in them; a photo is a tenth of that as JPEG.
        const png = image.toPNG();
        return done(
          png.length < SHARP_BYTES
            ? `data:image/png;base64,${png.toString('base64')}`
            : `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`,
        );
      }
      case 'terminal': {
        if (!isAbsolute(request.value) || !statSync(request.value).isDirectory()) {
          throw new Error('A terminal opens only in an existing folder');
        }
        // A window of its own for the person: the app never types into it and does not keep it.
        const child = spawn('powershell.exe', ['-NoLogo', '-NoExit'], {
          cwd: request.value,
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.on('error', () => undefined);
        child.unref();
        return done(null);
      }
    }
  } catch (error) {
    return {
      type: 'osResult',
      id: request.id,
      ok: false,
      value: null,
      error: error instanceof Error ? error.message : 'The request failed',
    };
  }
}
