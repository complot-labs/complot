import type { OsRequest, OsResult } from '../../shared/host-control';

/**
 * OS services that only the main process can use, reached over the host's
 * parent port: the OS-protected store and the recycle bin. Absent (`null`)
 * when the host runs without Electron (unit tests).
 */
export interface OsBridge {
  encrypt(text: string): Promise<string>;
  decrypt(cipher: string): Promise<string>;
  trash(path: string): Promise<void>;
  /** Shows the path selected in Explorer. */
  reveal(path: string): Promise<void>;
  /** Opens a file with its default app. */
  open(path: string): Promise<void>;
  /** Windows holds notifications back now: focus assist, a full-screen app, a presentation. */
  quiet?(): Promise<boolean>;
  /** The system's folder dialog, over the app's window; `null` when the person cancels. */
  pickFolder?(): Promise<string | null>;
  /** A PowerShell window of the person's own, in that folder. */
  terminal?(folder: string): Promise<void>;
  /** The system's save dialog, suggesting this file name; `null` when the person cancels. */
  pickSave?(name: string): Promise<string | null>;
  /** A web address in the person's own browser (a service's sign-in page). */
  openUrl?(url: string): Promise<void>;
  /** A picture, or a clip's first frame, no wider than that; `null` when the system cannot. */
  small?(path: string, width: number): Promise<{ bytes: Buffer; mime: string } | null>;
}

const TIMEOUT_MS = 15_000;
/** A dialog stays open while the person looks for the folder. */
const DIALOG_TIMEOUT_MS = 30 * 60_000;

interface ParentPortLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
}

let shared: OsBridge | null | undefined;

export function parentPortBridge(): OsBridge | null {
  if (shared !== undefined) return shared;
  const port = (process as unknown as { parentPort?: ParentPortLike }).parentPort;
  shared = port === undefined ? null : createBridge(port);
  return shared;
}

export function createBridge(port: ParentPortLike): OsBridge {
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: string | null) => void; reject: (error: Error) => void }
  >();
  port.on('message', (event) => {
    const data = event.data as Partial<OsResult> | null;
    if (data?.type !== 'osResult' || typeof data.id !== 'number') return;
    const waiter = pending.get(data.id);
    if (waiter === undefined) return;
    pending.delete(data.id);
    if (data.ok) waiter.resolve(data.value ?? null);
    else waiter.reject(new Error(data.error ?? 'The request failed'));
  });
  const ask = (op: OsRequest['op'], value: string): Promise<string | null> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(
        () => {
          pending.delete(id);
          reject(new Error('The main process did not answer in time'));
        },
        op === 'pickFolder' || op === 'pickSave' ? DIALOG_TIMEOUT_MS : TIMEOUT_MS,
      );
      pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      port.postMessage({ type: 'os', id, op, value } satisfies OsRequest);
    });
  return {
    encrypt: async (text) => (await ask('encrypt', text)) ?? '',
    decrypt: async (cipher) => (await ask('decrypt', cipher)) ?? '',
    trash: async (path) => {
      await ask('trash', path);
    },
    reveal: async (path) => {
      await ask('reveal', path);
    },
    open: async (path) => {
      await ask('open', path);
    },
    quiet: async () => (await ask('quiet', '')) === '1',
    pickFolder: () => ask('pickFolder', ''),
    pickSave: (name) => ask('pickSave', name),
    terminal: async (folder) => {
      await ask('terminal', folder);
    },
    openUrl: async (url) => {
      await ask('openUrl', url);
    },
    small: async (path, width) => {
      const made = await ask('small', JSON.stringify({ path, width }));
      const [, mime, bytes] = /^data:([a-z/]+);base64,(.+)$/.exec(made ?? '') ?? [];
      if (mime === undefined || bytes === undefined) return null;
      return { mime, bytes: Buffer.from(bytes, 'base64') };
    },
  };
}
