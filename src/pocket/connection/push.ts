import type { Contract } from '../../shared/contract';
import type { RpcClient } from '../../shared/rpc/client';
import type { Push, PushState } from './index';

/** The page's worker, at the root: it must stand above every address it speaks for. */
const WORKER = '/worker.js';

export interface PushHandle {
  readonly push: Push;
  /** The computer answers: what this phone has is told again when it changed. */
  opened(): void;
}

const possible = (): boolean =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

/** Notifications of this page or icon. Asked only by a press, and only once the computer answers. */
export function openPush(rpc: RpcClient<Contract>, changed: () => void): PushHandle {
  let state: PushState = 'unsupported';
  let key: string | null = null;

  const set = (next: PushState): PushState => {
    if (next !== state) {
      state = next;
      changed();
    }
    return next;
  };

  const worker = async (): Promise<ServiceWorkerRegistration> => {
    await navigator.serviceWorker.register(WORKER, { scope: '/', updateViaCache: 'none' });
    return navigator.serviceWorker.ready;
  };

  const tell = async (subscription: PushSubscription): Promise<void> => {
    const { endpoint, keys } = subscription.toJSON();
    if (endpoint === undefined || keys?.p256dh === undefined || keys.auth === undefined) return;
    await rpc.call('pocket.subscribe', { endpoint, p256dh: keys.p256dh, auth: keys.auth });
  };

  const subscribe = async (): Promise<PushState> => {
    key ??= await rpc.call('pocket.pushKey');
    const registration = await worker();
    const wanted = bytesOf(key);
    let subscription = await registration.pushManager.getSubscription();
    const its = subscription?.options.applicationServerKey;
    if (its !== null && its !== undefined && !same(new Uint8Array(its), wanted)) {
      // Made for another key (the computer's data is new): it can never be used again.
      await subscription?.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: wanted,
    });
    await tell(subscription);
    return set('on');
  };

  /** The person is here: what was shown to call them is taken down. */
  const clear = async (): Promise<void> => {
    if (!possible()) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    for (const shown of (await registration?.getNotifications()) ?? []) shown.close();
  };

  const read = async (): Promise<PushState> => {
    if (!possible()) return set('unsupported');
    if (Notification.permission === 'denied') return set('blocked');
    if (Notification.permission === 'default') return set('ask');
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = (await registration?.pushManager.getSubscription()) ?? null;
    return set(subscription === null ? 'off' : 'on');
  };
  void read().catch(() => undefined);

  return {
    push: {
      get state() {
        return state;
      },
      async ask() {
        if (!possible()) return set('unsupported');
        // First of all, while the press still counts as one.
        const permission = await Notification.requestPermission();
        if (permission === 'denied') return set('blocked');
        if (permission !== 'granted') return set('ask');
        return subscribe();
      },
      async stop() {
        if (!possible()) return;
        const registration = await navigator.serviceWorker.getRegistration('/');
        await (await registration?.pushManager.getSubscription())?.unsubscribe();
        await rpc.call('pocket.unsubscribe').catch(() => undefined);
        await read();
      },
    },
    opened() {
      void clear().catch(() => undefined);
      void read()
        .then(async (now) => {
          // Fetched ahead: the press that asks cannot wait for it.
          key ??= now === 'unsupported' ? null : await rpc.call('pocket.pushKey');
          if (now === 'on') await subscribe();
        })
        .catch(() => undefined);
    },
  };
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}
