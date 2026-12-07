/**
 * Settings › Apps: the services an agent can be connected to, by kind, the
 * apps the person connected and the form that adds any other tool server.
 * A listed service signs in with the person's own account, in their browser;
 * a service without a way in for apps (Gmail) is signed in to on an agent's
 * computer instead, by the person, in that agent's own browser.
 */
import { type FormEvent, useState } from 'react';
import type {
  AppSignState,
  AppTest,
  AppTransportDraft,
  ConnectedApp,
} from '../../../../shared/agents';
import {
  APP_CATALOG,
  APP_KINDS,
  type AppKind,
  type CatalogApp,
} from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { Icon } from '../../../ui/Icon';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem } from '../../../ui/Menu';
import { SearchField } from '../../../ui/SearchField';
import { Segmented } from '../../../ui/Segmented';
import { Spinner } from '../../../ui/Spinner';
import { Textarea } from '../../../ui/Textarea';
import { fail, messageOf } from '../actions';
import { useApps } from '../apps';
import { showComputer, signInOnComputer, siteOf } from '../sites';
import { useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { logoOf } from './logos';
import { type AppsStrings, appsStrings } from './strings';

// ------------------------------------------------------------------ words

/** What a listed service, or a connected app, lets an agent do: one line. */
export function lineOf(app: ConnectedApp | CatalogApp, s: AppsStrings): string {
  const service = 'transport' in app ? serviceOf(app) : app.id;
  const listed: Record<string, string> = {
    gmail: s.lineGmail,
    fastmail: s.lineFastmail,
    linear: s.lineLinear,
    notion: s.lineNotion,
    todoist: s.lineTodoist,
    clickup: s.lineClickup,
    airtable: s.lineAirtable,
    miro: s.lineMiro,
    sentry: s.lineSentry,
    supabase: s.lineSupabase,
    huggingface: s.lineHuggingface,
    stripe: s.lineStripe,
    intercom: s.lineIntercom,
  };
  if (service !== null && listed[service] !== undefined) return listed[service];
  if (!('transport' in app)) return '';
  if (app.transport.kind === 'command') return s.lineCommand;
  if (app.transport.kind === 'site') {
    return s.lineSite(app.transport.domains[0] ?? app.transport.url);
  }
  try {
    return s.lineAddress(new URL(app.transport.url).host);
  } catch {
    return app.transport.url;
  }
}

export function kindLabel(kind: AppKind, s: AppsStrings): string {
  switch (kind) {
    case 'mail':
      return s.kindMail;
    case 'productivity':
      return s.kindProductivity;
    case 'design':
      return s.kindDesign;
    case 'developer':
      return s.kindDeveloper;
    default:
      return s.kindBusiness;
  }
}

/** Why a sign-in did not finish, in the page's language. */
export function failedWords(app: ConnectedApp, s: AppsStrings): string {
  switch (app.signIn?.reason) {
    case 'denied':
      return s.failedDenied;
    case 'timeout':
      return s.failedTimeout;
    case 'cancelled':
      return s.failedCancelled;
    case 'noSignIn':
      return s.failedNoSignIn;
    case 'unsupported':
      return s.failedUnsupported;
    case 'unreachable':
      return s.failedUnreachable;
    case 'storage':
      return s.failedStorage;
    case 'expired':
      return s.lapsed;
    default:
      return s.failedRefused;
  }
}

// ------------------------------------------------------------------ tile

/** The listed service an app signs in to, if any. */
export function serviceOf(app: ConnectedApp): string | null {
  return app.transport.kind === 'account' || app.transport.kind === 'site'
    ? app.transport.service
    : null;
}

/**
 * A service's logo as its maker publishes it, the variant for the theme's
 * background; a service without one gets its initial on a neutral tile. The
 * files are bundled (logos.ts): nothing is fetched to draw them.
 */
export function AppTile({
  name,
  service,
  size = 28,
}: {
  readonly name: string;
  readonly service: string | null;
  readonly size?: 20 | 28;
}) {
  const logo = logoOf(service);
  if (logo !== null) {
    return (
      <span className="ag-tile" data-size={size} data-logo="" aria-hidden="true">
        {logo.light === logo.dark ? (
          <img src={logo.light} alt="" draggable={false} />
        ) : (
          <>
            <img src={logo.light} alt="" draggable={false} data-for="light" />
            <img src={logo.dark} alt="" draggable={false} data-for="dark" />
          </>
        )}
      </span>
    );
  }
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  return (
    <span className="ag-tile" data-size={size} aria-hidden="true">
      {initial}
    </span>
  );
}

// ------------------------------------------------------------------ state

/** Where an app's sign-in stands: one line, the same words and colour wherever it is shown. */
export function AppState({
  state,
  words,
}: {
  readonly state: AppSignState;
  readonly words: string;
}) {
  return (
    <span className="ag-app-state" data-state={state}>
      {state === 'signingIn' && <Spinner size={12} />}
      {(state === 'lapsed' || state === 'failed') && <Icon name="triangle-alert" size={12} />}
      {words}
    </span>
  );
}

/** Where an app signed in with its own account stands, when it is not simply connected. */
export function accountStateWords(app: ConnectedApp, s: AppsStrings): string {
  const state = app.signIn?.state ?? 'failed';
  return state === 'signingIn' ? s.signingIn : state === 'lapsed' ? s.lapsed : failedWords(app, s);
}

/** Where a site signed in to on an agent's computer stands, naming that computer. */
export function siteStateWords(app: ConnectedApp, agent: string, s: AppsStrings): string {
  switch (app.signIn?.state) {
    case 'connected':
      return s.siteSignedIn(agent);
    case 'signingIn':
      return s.siteSigningIn(agent);
    case 'lapsed':
      return app.signIn.reason === 'signedOut' ? s.siteSignedOutOn(agent) : s.siteExpiredOn(agent);
    default:
      return s.siteNotSignedIn(agent);
  }
}

// ------------------------------------------------------------------ view

interface AppsView {
  readonly query: string;
  /** `all`, one kind's every service, or the custom form. */
  readonly show: 'all' | 'custom' | AppKind;
}

const view = createStore<AppsView>({ query: '', show: 'all' });

/** At the end of the page's title line: the search and "Add custom". */
export function AppsTools() {
  const s = useStrings(appsStrings);
  const state = useStore(view);
  return (
    <>
      <SearchField
        fieldClassName="ag-apps-search"
        aria-label={s.search}
        placeholder={s.search}
        value={state.query}
        onChange={(event) => {
          const query = event.target.value;
          view.set((before) => ({ query, show: before.show === 'custom' ? 'all' : before.show }));
        }}
      />
      <Button
        size={28}
        variant="outline"
        icon="plus"
        data-action="add-custom"
        onClick={() => view.set({ query: '', show: 'custom' })}
      >
        {s.addCustom}
      </Button>
    </>
  );
}

const matches = (query: string, ...texts: string[]): boolean => {
  const q = query.trim().toLowerCase();
  return q === '' || texts.some((text) => text.toLowerCase().includes(q));
};

/** How many of a kind show before "See all". */
const FIRST = 4;

/** The page: the apps connected, then every listed service by kind. */
export function AppsPage() {
  const s = useStrings(appsStrings);
  const state = useStore(view);
  const apps = useApps();

  if (state.show === 'custom') {
    return (
      <div className="ag-apps">
        <button
          type="button"
          className="ag-apps-back"
          onClick={() => view.set((before) => ({ ...before, show: 'all' }))}
        >
          <Icon name="arrow-left" size={14} />
          {s.allApps}
        </button>
        <div className="ui-settings-card">
          <AddApp onAdded={() => view.set((before) => ({ ...before, show: 'all' }))} />
        </div>
      </div>
    );
  }

  const mine = apps.apps.filter((app) => matches(state.query, app.name, lineOf(app, s)));
  const listed = APP_CATALOG.filter((app) => matches(state.query, app.name, lineOf(app, s)));
  const kinds = (state.show === 'all' ? APP_KINDS : [state.show]).filter((kind) =>
    listed.some((app) => app.kind === kind),
  );
  const searching = state.query.trim() !== '';
  const nothing = searching && mine.length === 0 && listed.length === 0;

  return (
    <div className="ag-apps" data-show={state.show}>
      {state.show !== 'all' && (
        <button
          type="button"
          className="ag-apps-back"
          onClick={() => view.set((before) => ({ ...before, show: 'all' }))}
        >
          <Icon name="arrow-left" size={14} />
          {s.allApps}
        </button>
      )}
      {nothing && <p className="ag-apps-empty">{s.noMatch(state.query.trim())}</p>}
      {state.show === 'all' && (apps.phase === 'error' || mine.length > 0) && (
        <section className="ag-apps-group" data-block="mine" aria-label={s.yourApps}>
          <h3 className="ui-settings-label">{s.yourApps}</h3>
          <div className="ui-settings-card">
            {apps.phase === 'error' && (
              <p className="ag-apps-note" role="alert">
                {apps.error}
              </p>
            )}
            {mine.length > 0 && (
              <ul className="ag-apps-list">
                {mine.map((app) =>
                  app.transport.kind === 'site' ? (
                    <SiteRow key={app.id} app={app} />
                  ) : app.transport.kind === 'account' ? (
                    <AccountRow key={app.id} app={app} />
                  ) : (
                    <CustomRow key={app.id} app={app} />
                  ),
                )}
              </ul>
            )}
          </div>
        </section>
      )}
      {kinds.map((kind) => {
        const all = listed.filter((app) => app.kind === kind);
        const shown = state.show === 'all' && !searching ? all.slice(0, FIRST) : all;
        return (
          <section
            key={kind}
            className="ag-apps-group"
            data-kind={kind}
            aria-label={kindLabel(kind, s)}
          >
            <div className="ag-kind-head">
              <h3 className="ui-settings-label">
                {kindLabel(kind, s)}
                <span className="ag-kind-count">{all.length}</span>
              </h3>
              {state.show === 'all' && !searching && all.length > FIRST && (
                <Button
                  size={24}
                  variant="quiet"
                  data-action="see-all"
                  onClick={() => view.set((before) => ({ ...before, show: kind }))}
                >
                  {s.seeAll}
                </Button>
              )}
            </div>
            <ul className="ag-catalog">
              {shown.map((app) =>
                app.site !== undefined ? (
                  <SiteCatalogRow
                    key={app.id}
                    app={app}
                    signedIn={apps.apps.filter((entry) => siteOf(entry)?.service === app.id)}
                  />
                ) : (
                  <CatalogRow
                    key={app.id}
                    app={app}
                    connected={apps.apps.find(
                      (entry) =>
                        entry.transport.kind === 'account' && entry.transport.service === app.id,
                    )}
                  />
                ),
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * A listed service: its tile, name and line, and Connect. One already in "Your
 * apps" says only that: where its sign-in stands is written there, once.
 */
function CatalogRow({
  app,
  connected,
}: {
  readonly app: CatalogApp;
  readonly connected: ConnectedApp | undefined;
}) {
  const s = useStrings(appsStrings);
  const [busy, setBusy] = useState(false);
  const connect = (): void => {
    setBusy(true);
    host
      .call('agents.connectApp', { service: app.id })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <li className="ag-catalog-row" data-service={app.id}>
      <AppTile name={app.name} service={app.id} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <span className="ag-app-where">{lineOf(app, s)}</span>
      </div>
      {connected === undefined ? (
        <Button size={28} variant="outline" loading={busy} onClick={connect}>
          {s.connect}
        </Button>
      ) : (
        <span className="ag-catalog-state">{s.inYourApps}</span>
      )}
    </li>
  );
}

/**
 * A service signed in to on an agent's computer: Sign in asks on which agent's
 * computer, then opens it at the service's sign-in page in the person's hands.
 * What the service's own documents say about such a browser is on its row. An
 * agent already signed in (or signing in) has its row in "Your apps" instead.
 */
function SiteCatalogRow({
  app,
  signedIn,
}: {
  readonly app: CatalogApp;
  readonly signedIn: readonly ConnectedApp[];
}) {
  const s = useStrings(appsStrings);
  const { agents } = useAgents();
  const [busy, setBusy] = useState(false);
  const signIn = (agentId: string): void => {
    setBusy(true);
    signInOnComputer(agentId, { service: app.id })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  // Once it is in Your apps its state is there, once: here it only says so. Another agent's
  // computer is signed in from that agent's own panel.
  const added = signedIn.length > 0;
  return (
    <li className="ag-catalog-row" data-service={app.id} data-site="">
      <AppTile name={app.name} service={app.id} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        {/* One grey line: what it is for (what its maker says of such a browser is said where
            the person signs in). */}
        <span className="ag-app-where">
          {agents.length === 0 ? `${lineOf(app, s)} · ${s.signInNeedsAgent}` : lineOf(app, s)}
        </span>
      </div>
      {added && <span className="ag-catalog-state">{s.inYourApps}</span>}
      {!added && agents.length > 0 && (
        <Menu
          side="bottom"
          align="end"
          trigger={
            <Button size={28} variant="outline" loading={busy} data-action="sign-in-site">
              {s.signIn}
            </Button>
          }
        >
          {agents.map((agent) => (
            <MenuItem key={agent.id} icon="app-window" onSelect={() => signIn(agent.id)}>
              {s.onComputerOf(agent.name)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </li>
  );
}

function removeApp(app: ConnectedApp, s: AppsStrings): void {
  void confirm({
    title: s.removeTitle(app.name),
    body: app.transport.kind === 'site' ? s.siteRemoveBody : s.removeBody,
    confirmLabel: s.remove,
    danger: true,
  }).then((yes) => {
    if (yes) void host.call('agents.removeApp', { id: app.id }).catch(fail);
  });
}

/** An app signed in with its own account: where its sign-in stands and the one thing to do. */
function AccountRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const [testing, setTesting] = useState(false);
  const state = app.signIn?.state ?? 'failed';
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
  const line =
    state === 'connected'
      ? last?.ok
        ? s.connectedTools(last.tools.length)
        : s.connected
      : accountStateWords(app, s);
  return (
    <li className="ag-app" data-app={app.name} data-state={state}>
      <AppTile name={app.name} service={serviceOf(app)} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <AppState state={state} words={line} />
      </div>
      {state === 'signingIn' && (
        <Button
          size={28}
          variant="outline"
          data-action="stop-sign-in"
          onClick={() => void host.call('agents.cancelSignIn', { id: app.id }).catch(fail)}
        >
          {s.stop}
        </Button>
      )}
      {state === 'connected' && (
        <Button size={28} variant="outline" loading={testing} onClick={test}>
          {s.test}
        </Button>
      )}
      {state === 'lapsed' && (
        <Button size={28} variant="outline" data-action="reconnect" onClick={reconnect}>
          {s.reconnect}
        </Button>
      )}
      {state === 'failed' && (
        <Button size={28} variant="outline" data-action="try-again" onClick={reconnect}>
          {s.tryAgain}
        </Button>
      )}
      {state !== 'signingIn' && (
        <Button
          size={28}
          variant="danger"
          data-action="remove-app"
          onClick={() => removeApp(app, s)}
        >
          {s.remove}
        </Button>
      )}
    </li>
  );
}

/**
 * A site signed in to on an agent's computer: on whose computer, where the
 * sign-in stands, what that agent can do there, and the one thing to do.
 */
function SiteRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const { agents } = useAgents();
  const [busy, setBusy] = useState(false);
  const site = siteOf(app);
  if (site === null) return null;
  const agent = agents.find((entry) => entry.id === site.agentId);
  const name = agent?.name ?? '';
  const state = app.signIn?.state ?? 'failed';
  const run = (work: Promise<unknown>): void => {
    setBusy(true);
    work.catch(fail).finally(() => setBusy(false));
  };
  const again = (): void => run(signInOnComputer(site.agentId, { id: app.id }));
  return (
    <li className="ag-app" data-app={app.name} data-state={state} data-site="">
      <AppTile name={app.name} service={serviceOf(app)} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <AppState state={state} words={siteStateWords(app, name, s)} />
        {state === 'connected' && <span className="ag-app-where">{s.siteCan(name, app.name)}</span>}
        {/* Not signed in: what Google says of a browser inside an app, said once, here, beside
            Sign in again. */}
        {state === 'failed' && serviceOf(app) === 'gmail' && (
          <span className="ag-app-where">{s.gmailRefusal}</span>
        )}
      </div>
      {state === 'connected' && (
        <Button
          size={28}
          variant="outline"
          loading={busy}
          data-action="sign-out"
          onClick={() => run(host.call('agents.signOutSite', { id: app.id }))}
        >
          {s.signOut}
        </Button>
      )}
      {state === 'signingIn' && (
        <Button
          size={28}
          variant="outline"
          data-action="open-computer"
          onClick={() => {
            const tabId = app.signIn?.tabId ?? null;
            if (tabId === null) again();
            else showComputer(site.agentId, tabId);
          }}
        >
          {s.openComputer}
        </Button>
      )}
      {(state === 'lapsed' || state === 'failed') && (
        <Button
          size={28}
          variant="outline"
          loading={busy}
          data-action="sign-in-again"
          onClick={again}
        >
          {s.signInAgain}
        </Button>
      )}
      {state !== 'signingIn' && (
        <Button
          size={28}
          variant="danger"
          data-action="remove-app"
          onClick={() => removeApp(app, s)}
        >
          {s.remove}
        </Button>
      )}
    </li>
  );
}

// ---------------------------------------------------------- custom apps

/** `NAME=value` or `Name: value` lines as a record; lines without a name are left out. */
function pairs(text: string, separator: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(separator);
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (name !== '') out[name] = line.slice(at + 1).trim();
  }
  return out;
}

/** A command line split at spaces, keeping what is inside double quotes together. */
function words(line: string): string[] {
  return (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));
}

export function summary(app: ConnectedApp): string {
  return app.transport.kind === 'command'
    ? [app.transport.command, ...app.transport.args].join(' ')
    : app.transport.url;
}

/** Why the last test failed, in the page's language; an unknown cause keeps the engine's words. */
function testWords(test: AppTest, s: AgentsStrings): string {
  switch (test.reason) {
    case 'unreachable':
      return s.appUnreachable;
    case 'status':
      return s.appStatus(test.error ?? '');
    case 'timeout':
      return s.appTimeout;
    case 'notStarted':
      return s.appNotStarted;
    case 'stopped':
      return s.appStopped;
    default:
      return s.appFailed(test.error ?? '');
  }
}

/** An app added by its address or its command: tested and removed here. */
function CustomRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(appsStrings);
  const [testing, setTesting] = useState(false);
  const test = (): void => {
    setTesting(true);
    host
      .call('agents.testApp', { id: app.id })
      .catch(fail)
      .finally(() => setTesting(false));
  };
  const last = app.lastTest;
  return (
    <li className="ag-app" data-app={app.name}>
      <AppTile name={app.name} service={null} />
      <div className="ag-app-text">
        <span className="ag-app-name">
          {app.name}
          <span className="ag-app-tag">{w.custom}</span>
        </span>
        <span className="ag-app-where">{summary(app)}</span>
        {last !== null && (
          <span className="ag-app-test" data-ok={last.ok ? '' : undefined}>
            {last.ok ? s.appOk(last.tools.length) : testWords(last, s)}
          </span>
        )}
      </div>
      <Button size={28} variant="outline" loading={testing} onClick={test}>
        {s.appTest}
      </Button>
      <Button size={28} variant="danger" data-action="remove-app" onClick={() => removeApp(app, w)}>
        {s.appRemove}
      </Button>
    </li>
  );
}

function AddApp({ onAdded }: { readonly onAdded: () => void }) {
  const s = useStrings(agentsStrings);
  const [kind, setKind] = useState<'http' | 'command'>('http');
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [secrets, setSecrets] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<'name' | 'where' | null>(null);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = name.trim();
    const target = where.trim();
    // What is missing is said for the field that lacks it, and that field is marked.
    if (given === '' || target === '') {
      setMissing(given === '' ? 'name' : 'where');
      setProblem(
        given === '' ? s.appNeedsName : kind === 'http' ? s.appNeedsUrl : s.appNeedsCommand,
      );
      return;
    }
    setMissing(null);
    let transport: AppTransportDraft;
    if (kind === 'http') {
      transport = { kind: 'http', url: target, headers: pairs(secrets, ':') };
    } else {
      const [command = '', ...args] = words(target);
      transport = { kind: 'command', command, args, cwd: null, env: pairs(secrets, '=') };
    }
    setBusy(true);
    setProblem(null);
    host
      .call('agents.addApp', { name: given, transport })
      .then(() => {
        setName('');
        setWhere('');
        setSecrets('');
        onAdded();
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false));
  };

  // What is missing is said under the field that lacks it; anything else, above the button.
  const said = problem !== null && (
    <p className="ag-form-problem" role="alert">
      {problem}
    </p>
  );
  return (
    <form className="ag-app-add" onSubmit={submit}>
      <span className="ag-detail-label">{s.appAdd}</span>
      <Segmented
        label={s.appAdd}
        value={kind}
        onValueChange={setKind}
        options={[
          { value: 'http', label: s.appHttp },
          { value: 'command', label: s.appCommand },
        ]}
      />
      <Input
        size={28}
        value={name}
        maxLength={60}
        placeholder={s.appName}
        aria-label={s.appName}
        invalid={missing === 'name'}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      {missing === 'name' && said}
      <Input
        size={28}
        value={where}
        placeholder={kind === 'http' ? s.appUrl : s.appCommandLine}
        aria-label={kind === 'http' ? s.appUrl : s.appCommandLine}
        spellCheck={false}
        invalid={missing === 'where'}
        onChange={(event) => setWhere(event.currentTarget.value)}
      />
      {missing === 'where' && said}
      <Textarea
        rows={2}
        maxHeight="8rem"
        value={secrets}
        placeholder={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
        aria-label={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
        spellCheck={false}
        onChange={(event) => setSecrets(event.currentTarget.value)}
      />
      {missing === null && said}
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button type="submit" size={28} variant="primary" loading={busy}>
          {s.appSave}
        </Button>
      </div>
    </form>
  );
}
