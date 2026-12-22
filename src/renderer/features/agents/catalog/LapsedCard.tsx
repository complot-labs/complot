/**
 * Where an agent stopped because an app no longer took its sign-in: a card in
 * that conversation whose one press renews it. The card follows the app: it
 * waits for the browser, says why it did not finish, and once the app is back
 * it is one quiet line, and the agent goes on by itself (`app-lapses.ts`).
 */
import type { ReactNode } from 'react';
import type { ConnectedApp } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import type { Item } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Spinner } from '../../../ui/Spinner';
import { openSettings } from '../../settings/dialog-store';
import { fail } from '../actions';
import { useApps } from '../apps';
import { Card } from '../presence/Cards';
import { entryStrings } from './entries/strings';
import { isFeed, mailAddressOf } from './listing';
import { failedWords, serviceOf } from './parts';
import { appsStrings } from './strings';
import { openAddedApp, openEntry } from './view';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

/** Opens the app's own page in Settings, where a key or an address is given again. */
function openPage(app: ConnectedApp): void {
  const service = serviceOf(app);
  openSettings('apps');
  if (service !== null && catalogApp(service) !== null) openEntry(service);
  else openAddedApp(app.id);
}

export function LapsedCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const { apps } = useApps();
  const app = apps.find((one) => one.id === item.notice.subject?.id);
  const state = app?.signIn?.state;
  // Back, or removed since: the notice's own quiet line says it.
  if (app === undefined || item.notice.code !== 'appLapsed' || state === 'connected') {
    return fallback;
  }
  const byKey = app.transport.kind === 'key';
  const title = !byKey
    ? s.cardSignIn(app.name)
    : mailAddressOf(app) !== null
      ? s.cardPassword(app.name)
      : isFeed(app)
        ? s.cardAddress(app.name)
        : s.cardKey(app.name);
  return (
    <Card mark="plug" title={title} state={state ?? 'lapsed'} kind="app">
      {state === 'failed' && <p className="pr-line">{failedWords(app, s)}</p>}
      <div className="th-request-actions">
        {state === 'signingIn' ? (
          <>
            <span className="ag-more-line" role="status">
              <Spinner size={12} />
              {s.signingIn}
            </span>
            <Button
              size={28}
              variant="quiet"
              data-action="stop-sign-in"
              onClick={() => void host.call('agents.cancelSignIn', { id: app.id }).catch(fail)}
            >
              {s.stop}
            </Button>
          </>
        ) : byKey ? (
          <Button
            size={28}
            variant="primary"
            data-action="open-app-page"
            onClick={() => openPage(app)}
          >
            {mailAddressOf(app) !== null ? w.mailNew : isFeed(app) ? w.feedNew : w.keyNew}
          </Button>
        ) : (
          <Button
            size={28}
            variant="primary"
            data-action="reconnect"
            onClick={() => void host.call('agents.reconnectApp', { id: app.id }).catch(fail)}
          >
            {state === 'failed' ? s.tryAgain : s.reconnect}
          </Button>
        )}
      </div>
    </Card>
  );
}
