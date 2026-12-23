/**
 * The road of the development page (`stand.html`), in place of the real one: a computer held in
 * this page. The address says which state to show: `?road=pairing|away|removed|refused`, `?empty`,
 * `?lang=es`, `?accent=amber`, `?push=ask`, `?screen=none|taken|asked`.
 */
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import type { ConnectionStatus, PushState } from '../connection';
import { World } from './world';

const asked = new URLSearchParams(location.search);
const world = new World();
if (asked.has('empty')) world.empty();
const rpc = new RpcClient<Contract>({ timeoutMs: 20_000 });
const listeners = new Set<(status: ConnectionStatus) => void>();
let status = (asked.get('road') ?? 'connecting') as ConnectionStatus;
let push = (asked.get('push') ?? 'unsupported') as PushState;
let number: string | null = asked.has('number') ? '47' : null;

const tell = (next: ConnectionStatus): void => {
  status = next;
  for (const listener of [...listeners]) listener(next);
};
const connect = (): void => {
  rpc.attach(world.connect());
};
rpc.onStatus((next) => {
  if (next === 'connected') tell('open');
});
if (status === 'connecting') setTimeout(connect, 30);

const shots = new Map<string, string>();

globalThis.complotStandIn = {
  get status() {
    return status;
  },
  get number() {
    return number;
  },
  lastSeen: Date.now() - 38 * 60_000,
  computer: { name: 'Studio PC' },
  rpc,
  push: {
    get state() {
      return push;
    },
    ask: async () => {
      push = 'on';
      tell(status);
      return push;
    },
    stop: async () => {
      push = 'off';
      tell(status);
    },
  },
  onStatus: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  onFrame: (listener) => world.screen.onFrame(listener),
  onTarget: () => () => undefined,
  retry: () => {
    setTimeout(connect, 900);
  },
  pair: () => {
    number = '47';
    tell('pairing');
  },
  forget: async () => tell('pairing'),
  fileUrl: (_, path) => shots.get(path) ?? '/icon.svg',
  sendPicture: async (picture, name) => {
    await new Promise((done) => setTimeout(done, 700));
    const path = `C:\\pictures\\${name}`;
    shots.set(path, URL.createObjectURL(picture));
    return { path, name };
  },
};
