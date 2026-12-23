import type { NotifyTarget } from '../../shared/notify';
import { type PocketNotice, TARGET_KEY } from '../../shared/pocket';

/**
 * The part of the page's worker that belongs to the connection: a notification comes in, is
 * tapped, or was answered on the computer. Imported for what it does by the worker's own file.
 */

// The page's types do not know a worker's scope; this is what is used of it here.
interface WaitUntil extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface PushArrived extends WaitUntil {
  readonly data: { json(): unknown } | null;
}
interface Tapped extends WaitUntil {
  readonly notification: Notification;
}
interface OpenPage {
  readonly url: string;
  focus(): Promise<OpenPage>;
  postMessage(message: unknown): void;
}
interface WorkerScope {
  readonly registration: ServiceWorkerRegistration;
  readonly clients: {
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<OpenPage[]>;
    openWindow(url: string): Promise<OpenPage | null>;
  };
  addEventListener(type: 'push', listener: (event: PushArrived) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: Tapped) => void): void;
}
const scope = globalThis as unknown as WorkerScope;

function noticeOf(event: PushArrived): PocketNotice | null {
  try {
    const sent = event.data?.json() as { notice?: PocketNotice } | undefined;
    return typeof sent?.notice?.tag === 'string' ? sent.notice : null;
  } catch {
    return null;
  }
}

/** Not every phone puts a later one in the place of the one before by its tag: they are closed here. */
async function close(tag: string): Promise<void> {
  for (const shown of await scope.registration.getNotifications()) {
    if (shown.tag === tag) shown.close();
  }
}

async function arrived(notice: PocketNotice | null): Promise<void> {
  if (notice?.over === true) return close(notice.tag);
  // Whatever came, something is shown: a page that shows nothing loses its notifications.
  const { tag, title, body, target } = notice ?? {
    tag: 'app',
    title: 'Complot',
    body: '',
    target: null,
  };
  await close(tag);
  await scope.registration.showNotification(title, {
    body,
    tag,
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { target },
  });
}

async function tapped(notification: Notification): Promise<void> {
  notification.close();
  const target = (notification.data as { target?: NotifyTarget | null } | null)?.target ?? null;
  const [page] = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (page === undefined) {
    // After the `#`: it stays in the phone.
    const asked =
      target === null ? '' : `#${TARGET_KEY}=${encodeURIComponent(JSON.stringify(target))}`;
    await scope.clients.openWindow(`/${asked}`);
    return;
  }
  if (target !== null) page.postMessage({ type: 'open', target });
  await page.focus();
}

scope.addEventListener('push', (event) => event.waitUntil(arrived(noticeOf(event))));
scope.addEventListener('notificationclick', (event) => event.waitUntil(tapped(event.notification)));
