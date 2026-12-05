import { join } from 'node:path';
import { createFileLogger } from '../node/log';
import { fromMainPort, type MainPortLike } from '../node/port-transport';
import type { HostToMain, MainToHost } from '../shared/host-control';
import type { PeerInfo } from '../shared/rpc/spec';
import { type Kernel, startKernel } from './kernel/kernel';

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

const parent = process.parentPort;
const send = (message: HostToMain): void => parent.postMessage(message);
const waiting: { peer: PeerInfo; port: MainPortLike }[] = [];
let kernel: Kernel | undefined;
let stopping = false;

function isControl(value: unknown): value is MainToHost {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === 'connect' || type === 'shutdown';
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
  const port = event.ports[0];
  if (port === undefined) return;
  if (kernel === undefined) waiting.push({ peer: message.peer, port });
  else kernel.accept(fromMainPort(port), message.peer);
});

kernel = await startKernel({ dataDir, log });
for (const { peer, port } of waiting.splice(0)) kernel.accept(fromMainPort(port), peer);
send({ type: 'ready', pid: process.pid });
