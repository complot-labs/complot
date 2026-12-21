import { join } from 'node:path';
import { createFileLogger } from '../node/log';
import { fromMainPort, type MainPortLike } from '../node/port-transport';
import { HOST_START_AGAIN, type HostToMain, type MainToHost } from '../shared/host-control';
import type { PeerInfo } from '../shared/rpc/spec';
import { parseStorageAction, type StorageAction } from '../shared/storage';
import { type Kernel, startKernel } from './kernel/kernel';
import { Copies } from './storage/copies';
import { faultOf, StorageError } from './storage/fault';
import { restoreCopy } from './storage/restore';

/**
 * The host: a utility process that owns everything that must outlive the
 * window. Main brokers one MessagePort per peer (main itself and each window)
 * through the parent port; RPC then flows over those ports directly.
 */

const dataDir = process.env.COMPLOT_DATA_DIR;
if (dataDir === undefined || dataDir === '') {
  throw new Error('COMPLOT_DATA_DIR is required');
}

const log = createFileLogger({
  dir: join(dataDir, 'logs'),
  name: 'host',
  process: 'host',
  minLevel: process.env.COMPLOT_LOG_LEVEL === 'debug' ? 'debug' : 'info',
});

// Since the process began: what starting it and loading this bundle took.
log.info('host starting', { ms: Math.round(performance.now()) });

process.on('uncaughtException', (error) => {
  log.error('uncaught exception', { error });
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  log.error('unhandled rejection', { reason });
});

/** The window shows within this, or something is wrong with it: what waits for it starts anyway. */
const LAUNCH_LIMIT_MS = 20_000;
/** A start that failed for no reason of the database's is tried this often before it is said. */
const START_TRIES = 3;

const parent = process.parentPort;
const send = (message: HostToMain): void => parent.postMessage(message);
const waiting: { peer: PeerInfo; port: MainPortLike }[] = [];
let kernel: Kernel | undefined;
let stopping = false;
/** Set while the database cannot be used: what the person chooses is done, and nothing else. */
let act: ((action: StorageAction) => Promise<void>) | undefined;

const launched = Promise.withResolvers<void>();
setTimeout(launched.resolve, LAUNCH_LIMIT_MS).unref();

function isControl(value: unknown): value is MainToHost {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === 'connect' || type === 'shutdown' || type === 'launched' || type === 'storage-act';
}

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info('stopping');
  try {
    await kernel?.stop();
  } catch (error) {
    log.error('stop failed', { error });
  }
  send({ type: 'stopped' });
  log.close();
  process.exit(0);
}

parent.on('message', (event) => {
  const message: unknown = event.data;
  if (!isControl(message)) return;
  if (message.type === 'shutdown') {
    void stop();
    return;
  }
  if (message.type === 'launched') {
    launched.resolve();
    return;
  }
  if (message.type === 'storage-act') {
    const action = parseStorageAction(message.action);
    if (action !== null) void act?.(action);
    return;
  }
  const port = event.ports[0];
  if (port === undefined) return;
  if (kernel === undefined) waiting.push({ peer: message.peer, port });
  else kernel.accept(fromMainPort(port), message.peer);
});

/**
 * The database cannot be used. The host stays, with no connection to it, tells the window and
 * waits: it neither starts again by itself nor touches the file. A choice ends this process and
 * main starts a new one, so whatever comes next begins clean.
 */
function waitForChoice(folder: string, error: unknown): void {
  const copies = new Copies({ dataDir: folder, log: log.child('copies') });
  let working = false;
  act = async (action) => {
    if (working || stopping) return;
    working = true;
    if (action.type === 'restore') {
      const refused = await restoreCopy(action.copy, { dataDir: folder, copies, log });
      if (refused !== null) {
        working = false;
        send({ type: 'storage-fault', fault: faultOf(error, copies.list(), refused) });
        return;
      }
    }
    log.info('starting again', { after: action.type });
    log.close();
    process.exit(HOST_START_AGAIN);
  };
  send({ type: 'storage-fault', fault: faultOf(error, copies.list()) });
}

async function run(folder: string): Promise<void> {
  const version = process.env.COMPLOT_APP_VERSION;
  try {
    kernel = await startKernel({
      dataDir: folder,
      log,
      launched: launched.promise,
      ...(version === undefined || version === '' ? {} : { version }),
    });
  } catch (error) {
    log.error('the host did not start', { error });
    const attempt = Number(process.env.COMPLOT_HOST_ATTEMPT ?? '1');
    if (!(error instanceof StorageError) && attempt < START_TRIES) process.exit(1);
    waitForChoice(folder, error);
    return;
  }
  for (const { peer, port } of waiting.splice(0)) kernel.accept(fromMainPort(port), peer);
  send({ type: 'ready', pid: process.pid });
}

await run(dataDir);
