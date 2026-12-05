import { isAbsolute } from 'node:path';
import { safeStorage, shell } from 'electron';
import { isRunnablePath } from '../shared/files';
import type { OsRequest, OsResult } from '../shared/host-control';
import { quietTime } from './notify/quiet';

const MAX_VALUE = 1024 * 1024;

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
      v.op === 'quiet') &&
    typeof v.value === 'string' &&
    v.value.length <= MAX_VALUE
  );
}

/**
 * Answers a host domain's request for an OS service that only main can use:
 * the OS-protected store (async API) and the recycle bin. Never logs values.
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
