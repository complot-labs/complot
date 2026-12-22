/**
 * A page of Settings › Apps, in place of the list, with the way back above
 * it: a listed service's entry, or an app the person added by its address.
 * In order: the mark and the name; one line saying how it connects; what the
 * agent will be able to do; the one next step (Connect, the key field, the
 * steps of an app password, of a private address or of the person's own app,
 * or a sign-in on an agent's computer); and once connected, where it stands
 * with Test, what to ask an agent with it, the agents that use it, and Remove
 * or Sign out. Any other way in is one closed line under the first. Nothing
 * floats over the list.
 */
import { type ReactNode, useState } from 'react';
import type { Agent, ConnectedApp } from '../../../../shared/agents';
import { type CatalogApp, wayOf } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Collapsible } from '../../../ui/Collapsible';
import { fail } from '../actions';
import { showComputer, signInOnComputer, siteOf } from '../sites';
import { useAgents } from '../store';
import { agentsStrings } from '../strings';
import { AgentPick } from './AgentPick';
import { AskWith } from './AskWith';
import { KeyField, UseWith } from './EntryCard';
import { type EntryStrings, entryStrings } from './entries/strings';
import { FeedSetup } from './FeedSetup';
import {
  connectedAs,
  entryLine,
  failedTest,
  isFeed,
  mailAddressOf,
  storeAddressOf,
  wayLine,
} from './listing';
import { MailSetup } from './MailSetup';
import { OwnAppSetup, ReturnAddress } from './OwnApp';
import {
  AppState,
  AppTile,
  accountStateWords,
  connectedWords,
  failedWords,
  lineOf,
  Problem,
  serviceOf,
  siteStateWords,
  titleOf,
} from './parts';
import { StoreSetup } from './StoreSetup';
import { type AppsStrings, appsStrings } from './strings';
import { closePage } from './view';
import { removeApp, signOutSite, testWords } from './YourApps';

function PageHead({
  name,
  service,
  line,
}: {
  readonly name: string;
  readonly service: string | null;
  readonly line: string;
}) {
  return (
    <header className="ag-page-head">
      <AppTile name={name} service={service} size={40} />
      <span className="ag-page-title">
        <h3 className="ag-page-name">{name}</h3>
        <span className="ag-page-way">{line}</span>
      </span>
    </header>
  );
}

/** A listed service's page. */
export function EntryPage({
  entry,
  apps,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
}) {
  const w = useStrings(entryStrings);
  const way = wayOf(entry);
  const connections = connectedAs(entry, apps);
  const held = connections.find((app) => siteOf(app) === null);
  const working = connections.filter((app) => app.signIn?.state === 'connected');
  // Connected by its own server, a service may still be signed in to on agents' computers.
  const browserToo = entry.site !== undefined && (way !== 'browser' || held !== undefined);
  const ownToo = entry.ownApp !== undefined && way !== 'ownApp' && held === undefined;
  return (
    <div className="ag-page" data-page="entry" data-service={entry.id} data-way={way}>
      <PageHead name={entry.name} service={entry.id} line={wayLine(entry, w)} />
      <p className="ag-page-what">{entryLine(entry.id, w)}</p>
      {held !== undefined ? (
        <Held app={held} entry={entry} />
      ) : way === 'mail' ? (
        <MailSetup entry={entry} />
      ) : way === 'feed' ? (
        <FeedSetup entry={entry} />
      ) : way === 'ownApp' ? (
        <OwnAppSetup entry={entry} />
      ) : way === 'store' ? (
        <StoreSetup entry={entry} />
      ) : way === 'browser' ? (
        <>
          {working.length > 0 && <AskWith apps={working} />}
          <BrowserWay entry={entry} apps={apps} also={false} />
        </>
      ) : (
        <ServerConnect entry={entry} />
      )}
      {(ownToo || browserToo) && (
        <div className="ag-other-ways">
          {browserToo && (
            <OtherWay
              way="browser"
              title={w.browserToo}
              // What was begun there is shown without a press: signed in, or why it is not.
              open={connections.some((app) => siteOf(app) !== null)}
            >
              <BrowserWay entry={entry} apps={apps} also />
            </OtherWay>
          )}
          {ownToo && (
            <OtherWay way="own-app" title={w.byOwnApp} open={false}>
              <OwnAppSetup entry={entry} />
            </OtherWay>
          )}
        </div>
      )}
    </div>
  );
}

/** The page of an app the person added by its address (or a program connected before). */
export function AddedAppPage({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  return (
    <div className="ag-page" data-page="app" data-app={app.name}>
      <PageHead name={titleOf(app)} service={serviceOf(app)} line={lineOf(app, s, w)} />
      <Held app={app} entry={null} />
    </div>
  );
}

/** Another way in, closed under the page's first one until the person opens it. */
function OtherWay({
  way,
  title,
  open,
  children,
}: {
  readonly way: 'browser' | 'own-app';
  readonly title: string;
  readonly open: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="ag-other-way" data-other-way={way}>
      <Collapsible title={title} defaultOpen={open}>
        {children}
      </Collapsible>
    </div>
  );
}

/** Connect with the service's own sign-in, or its key instead where it takes one. */
function ServerConnect({ entry }: { readonly entry: CatalogApp }) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const [byKey, setByKey] = useState(entry.signIn === false);
  const [busy, setBusy] = useState(false);
  if (byKey) {
    return (
      <section className="ag-page-step">
        <KeyField target={{ service: entry.id }} entry={entry} />
        {entry.signIn !== false && (
          <Button
            size={28}
            variant="quiet"
            data-action="use-sign-in"
            onClick={() => setByKey(false)}
          >
            {w.useSignIn}
          </Button>
        )}
      </section>
    );
  }
  return (
    <section className="ag-page-step ag-page-actions">
      <Button
        size={28}
        variant="primary"
        loading={busy}
        data-action="connect"
        onClick={() => {
          setBusy(true);
          host
            .call('agents.connectApp', { service: entry.id })
            .catch(fail)
            .finally(() => setBusy(false));
        }}
      >
        {s.connect}
      </Button>
      {entry.key !== undefined && (
        <Button size={28} variant="quiet" data-action="use-key" onClick={() => setByKey(true)}>
          {w.useKey}
        </Button>
      )}
    </section>
  );
}

/** Who may use an app, in a few words: nobody yet, one or two by name, or how many. */
function whoWords(
  app: ConnectedApp,
  agents: readonly Agent[],
  s: AppsStrings,
  w: EntryStrings,
): string {
  const names = agents
    .filter((agent) =>
      app.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agent.id),
    )
    .map((agent) => agent.name);
  if (names.length === 0) return w.useNobody;
  return names.length <= 2 ? names.join(', ') : s.agents(names.length);
}

/**
 * A connection the app holds (a sign-in, a key, a server added by its
 * address): where it stands and its one action, the agents that use it, and
 * Remove, which forgets what is held.
 */
function Held({ app, entry }: { readonly app: ConnectedApp; readonly entry: CatalogApp | null }) {
  const s = useStrings(appsStrings);
  const a = useStrings(agentsStrings);
  const w = useStrings(entryStrings);
  const { agents } = useAgents();
  const [testing, setTesting] = useState(false);
  const [renewing, setRenewing] = useState(false);
  // The form again, for the refusal it answers: the next attempt (a new `at`) shows its own state.
  const [again, setAgain] = useState<{
    readonly focus: 'id' | 'secret';
    readonly at: number;
  } | null>(null);
  const kind = app.transport.kind;
  const signs = kind === 'account' || kind === 'key';
  const state = signs ? (app.signIn?.state ?? 'failed') : null;
  const reason = app.signIn?.reason ?? null;
  const clientId = kind === 'account' ? (app.transport.clientId ?? null) : null;
  // A store through the app's own connector: what it holds is given again in its own form.
  const store = entry !== null && storeAddressOf(app) !== null ? entry : null;
  // A mailbox: its address, and a new app password in its own form.
  const address = mailAddressOf(app);
  const mailbox = entry !== null && address !== null ? entry : null;
  // A calendar read at its private address, given again in its own form.
  const calendar = entry !== null && isFeed(app) ? entry : null;
  const test = (): void => {
    setTesting(true);
    host
      .call('agents.testApp', { id: app.id })
      .catch(fail)
      .finally(() => setTesting(false));
  };
  const reconnect = (): void => {
    void host.call('agents.reconnectApp', { id: app.id }).catch(fail);
  };
  const last = app.lastTest;
  const failed = failedTest(app);
  const usable = state === null || state === 'connected' || state === 'lapsed';

  // The service refused what the person's own app holds: its form again, ready for it.
  if (again !== null && again.at === app.signIn?.at && entry !== null && clientId !== null) {
    return (
      <section className="ag-page-step">
        <OwnAppSetup entry={entry} clientId={clientId} focus={again.focus} />
      </section>
    );
  }

  return (
    <section className="ag-page-step" data-held={app.name} data-state={state ?? undefined}>
      <div className="ui-settings-card ag-page-card">
        <div className="ag-page-row">
          <span className="ag-page-state">
            {state === 'failed' ? (
              <Problem>{failedWords(app, s)}</Problem>
            ) : state === null ? (
              last === null ? null : last.ok ? (
                <AppState state="connected" words={a.appOk(last.tools.length)} />
              ) : (
                <Problem>{testWords(last, a)}</Problem>
              )
            ) : state === 'connected' && failed !== null ? (
              // The sign-in holds, but its last Test had no answer: said in words, Test again.
              <Problem>{testWords(failed, a)}</Problem>
            ) : (
              <AppState
                state={state}
                words={
                  state !== 'connected'
                    ? accountStateWords(app, s, w)
                    : address === null
                      ? connectedWords(app, s)
                      : `${connectedWords(app, s)} · ${address}`
                }
              />
            )}
          </span>
          {state === 'signingIn' && kind === 'account' && (
            <Button
              size={28}
              variant="quiet"
              data-action="stop-sign-in"
              onClick={() => void host.call('agents.cancelSignIn', { id: app.id }).catch(fail)}
            >
              {s.stop}
            </Button>
          )}
          {(state === 'connected' || state === null) && (
            <Button size={28} variant="quiet" loading={testing} data-action="test" onClick={test}>
              {s.test}
            </Button>
          )}
          {kind === 'key' && state === 'connected' && !renewing && (
            <Button
              size={28}
              variant="quiet"
              data-action={
                mailbox !== null
                  ? 'new-app-password'
                  : calendar !== null
                    ? 'new-address'
                    : store === null
                      ? 'new-key'
                      : 'paste-again'
              }
              onClick={() => setRenewing(true)}
            >
              {mailbox !== null
                ? w.mailNew
                : calendar !== null
                  ? w.feedNew
                  : store === null
                    ? w.keyNew
                    : s.pasteAgain}
            </Button>
          )}
          {kind === 'account' && state === 'lapsed' && (
            <Button size={28} variant="primary" data-action="reconnect" onClick={reconnect}>
              {s.reconnect}
            </Button>
          )}
          {kind === 'account' && state === 'failed' && reason === 'unknownClient' && (
            <Button
              size={28}
              variant="primary"
              data-action="paste-again"
              onClick={() => setAgain({ focus: 'id', at: app.signIn?.at ?? 0 })}
            >
              {s.pasteAgain}
            </Button>
          )}
          {kind === 'account' && state === 'failed' && reason === 'wrongSecret' && (
            <Button
              size={28}
              variant="primary"
              data-action="paste-secret-again"
              onClick={() => setAgain({ focus: 'secret', at: app.signIn?.at ?? 0 })}
            >
              {s.pasteSecretAgain}
            </Button>
          )}
          {kind === 'account' &&
            state === 'failed' &&
            reason !== 'unknownClient' &&
            reason !== 'wrongSecret' && (
              <Button size={28} variant="primary" data-action="try-again" onClick={reconnect}>
                {s.tryAgain}
              </Button>
            )}
        </div>
        {kind === 'account' && state === 'failed' && reason === 'redirectMismatch' && (
          <div className="ag-page-row">
            <ReturnAddress />
          </div>
        )}
        {kind === 'key' && (renewing || state === 'lapsed' || state === 'failed') && (
          <div className="ag-page-row" data-layout="stack">
            {mailbox !== null ? (
              <MailSetup entry={mailbox} app={app} onConnected={() => setRenewing(false)} />
            ) : calendar !== null ? (
              <FeedSetup entry={calendar} app={app} onConnected={() => setRenewing(false)} />
            ) : store === null ? (
              <KeyField
                target={{ id: app.id }}
                entry={entry}
                onConnected={() => setRenewing(false)}
              />
            ) : (
              <StoreSetup entry={store} app={app} onConnected={() => setRenewing(false)} />
            )}
          </div>
        )}
      </div>
      {(state === null || state === 'connected') && <AskWith apps={[app]} />}
      {usable && (
        // The agents were named above, to ask one of them: who may use it is one line that says it,
        // and opens to change it.
        <div className="ag-other-way" data-block="who">
          <Collapsible title={w.useWith} trailing={whoWords(app, agents, s, w)}>
            <div className="ui-settings-card ag-page-card">
              <UseWith app={app} />
            </div>
          </Collapsible>
        </div>
      )}
      {state !== 'signingIn' && (
        <span className="ag-page-foot">
          <Button
            size={28}
            variant="quiet"
            className="ag-remove"
            data-action="remove-app"
            onClick={() => removeApp(app, s, entry === null ? closePage : undefined)}
          >
            {s.remove}
          </Button>
        </span>
      )}
    </section>
  );
}

/**
 * A service used in an agent's browser: per agent already signed in, where it
 * stands with Sign out beside it; then whose computer to sign in on, chosen
 * from their characters, and one Sign in.
 */
function BrowserWay({
  entry,
  apps,
  also,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
  /** Offered after the service's own server, as the second way. */
  readonly also: boolean;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const { agents } = useAgents();
  const [busy, setBusy] = useState<string | null>(null);
  const sites = connectedAs(entry, apps).filter((app) => siteOf(app) !== null);
  const siteFor = (agentId: string) => sites.find((app) => siteOf(app)?.agentId === agentId);
  const signIn = (agentId: string, target: { service: string } | { id: string }): void => {
    setBusy(agentId);
    signInOnComputer(agentId, target)
      .catch(fail)
      .finally(() => setBusy(null));
  };
  const held = agents.filter((agent) => siteFor(agent.id) !== undefined);
  const free = agents.filter((agent) => siteFor(agent.id) === undefined);
  const only = agents.length === 1 ? agents[0] : undefined;
  const [chosen, setChosen] = useState<string | null>(null);
  const pick =
    free.find((agent) => agent.id === chosen) ?? free.find((agent) => agent.primary) ?? free[0];
  return (
    <section className="ag-page-step" data-way-browser="">
      {/* As the page's first way, the line under its name says this already. */}
      {also && (
        <p className="ag-page-note">
          {only === undefined
            ? w.browserWhatMany(entry.name)
            : w.browserWhat(only.name, entry.name)}
        </p>
      )}
      {agents.length === 0 && <p className="ag-page-note">{w.browserNeedsAgent}</p>}
      {held.length > 0 && (
        <div className="ui-settings-card ag-page-card">
          {held.map((agent) => {
            const app = siteFor(agent.id) as ConnectedApp;
            const state = app.signIn?.state ?? 'failed';
            return (
              <div key={agent.id} className="ag-page-row" data-site={agent.name} data-state={state}>
                <span className="ag-page-state">
                  {state === 'failed' || state === 'lapsed' ? (
                    <Problem>
                      {siteStateWords(app, agent.name, s)}
                      {state === 'failed' && entry.id === 'gmail' ? ` · ${s.gmailRefusal}` : ''}
                    </Problem>
                  ) : (
                    <AppState state={state} words={siteStateWords(app, agent.name, s)} />
                  )}
                </span>
                {state === 'signingIn' && (
                  <Button
                    size={28}
                    variant="quiet"
                    data-action="open-computer"
                    onClick={() => {
                      const tabId = app.signIn?.tabId ?? null;
                      if (tabId === null) signIn(agent.id, { id: app.id });
                      else showComputer(agent.id, tabId);
                    }}
                  >
                    {s.openComputer}
                  </Button>
                )}
                {(state === 'failed' || state === 'lapsed') && (
                  <Button
                    size={28}
                    variant="primary"
                    loading={busy === agent.id}
                    data-action="sign-in-site"
                    onClick={() => signIn(agent.id, { id: app.id })}
                  >
                    {w.signInOn(agent.name)}
                  </Button>
                )}
                {state !== 'signingIn' && (
                  <Button
                    size={28}
                    variant="quiet"
                    data-action="sign-out"
                    onClick={() => signOutSite(app, agent.name, s)}
                  >
                    {s.signOut}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {pick !== undefined && (
        <>
          {free.length > 1 && (
            <AgentPick agents={free} value={pick.id} onChange={setChosen} label={w.browserWhose} />
          )}
          <Button
            size={28}
            variant={also ? 'outline' : 'primary'}
            icon="app-window"
            loading={busy === pick.id}
            data-action="sign-in-site"
            aria-label={w.signInOn(pick.name)}
            onClick={() => signIn(pick.id, { service: entry.id })}
          >
            {free.length > 1 ? s.signIn : w.signInOn(pick.name)}
          </Button>
        </>
      )}
    </section>
  );
}
