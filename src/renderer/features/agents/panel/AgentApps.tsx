/**
 * The apps an agent may use: only the apps switched on here reach it, so its
 * list of tools stays as small as the work needs (an app connected before
 * these switches is on until it is turned off). Each row says what the app
 * lets the agent do or, when it cannot be used right now, where its sign-in
 * stands instead, in the same words and colour as Settings › Apps. Sites
 * signed in to on this agent's computer are listed too: they are this agent's
 * alone, so they have no switch.
 */
import { useState } from 'react';
import type { Agent, ConnectedApp } from '../../../../shared/agents';
import { APP_CATALOG } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Menu, MenuItem } from '../../../ui/Menu';
import { SearchField } from '../../../ui/SearchField';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Switch } from '../../../ui/Switch';
import { openSettings } from '../../settings/dialog-store';
import { fail } from '../actions';
import { useApps } from '../apps';
import {
  AppState,
  AppTile,
  accountStateWords,
  lineOf,
  serviceOf,
  siteStateWords,
} from '../catalog/AppsPage';
import { entryStrings } from '../catalog/entries/strings';
import { fold } from '../catalog/listing';
import { appsStrings } from '../catalog/strings';
import { signOutSite } from '../catalog/YourApps';
import { signInOnComputer, siteOf } from '../sites';
import { agentsStrings } from '../strings';

const grantedTo = (app: ConnectedApp, agentId: string): boolean =>
  app.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agentId);

/** A site signed in to on this agent's computer: where it stands, and Sign out or Sign in again. */
function SiteSignInRow({ agent, app }: { readonly agent: Agent; readonly app: ConnectedApp }) {
  const w = useStrings(appsStrings);
  const [busy, setBusy] = useState(false);
  const state = app.signIn?.state ?? 'failed';
  const run = (work: Promise<unknown>): void => {
    setBusy(true);
    work.catch(fail).finally(() => setBusy(false));
  };
  return (
    <SettingsRow
      className="ag-row-inline ag-app-row"
      leading={<AppTile name={app.name} service={serviceOf(app)} size={20} />}
      label={app.name}
      helper={
        state === 'connected' ? (
          w.siteCan(agent.name, app.name)
        ) : (
          <AppState state={state} words={siteStateWords(app, agent.name, w)} />
        )
      }
    >
      {state === 'connected' ? (
        <Button
          size={28}
          variant="outline"
          data-action="sign-out"
          onClick={() => signOutSite(app, agent.name, w)}
        >
          {w.signOut}
        </Button>
      ) : state === 'signingIn' ? null : (
        <Button
          size={28}
          variant="outline"
          loading={busy}
          data-action="sign-in-again"
          onClick={() => run(signInOnComputer(agent.id, { id: app.id }))}
        >
          {w.signInAgain}
        </Button>
      )}
    </SettingsRow>
  );
}

/** Past this many apps the list has its own filter. */
const FILTER_FROM = 8;

export function AgentAppsCard({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(appsStrings);
  const e = useStrings(entryStrings);
  const apps = useApps();
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  // Another agent's sign-ins are its own: they are not listed here.
  const mine = apps.apps.filter((app) => siteOf(app)?.agentId === agent.id);
  const all = apps.apps.filter((app) => siteOf(app) === null);
  const words = fold(query).trim();
  const shared =
    words === ''
      ? all
      : all.filter((app) => fold(`${app.name} ${lineOf(app, w, e)}`).includes(words));
  // The filter narrows the sites signed in to on its computer too, by their name.
  const sites = words === '' ? mine : mine.filter((app) => fold(app.name).includes(words));
  const unsigned = APP_CATALOG.filter(
    (entry) => entry.site !== undefined && !mine.some((app) => siteOf(app)?.service === entry.id),
  );
  const signIn = (service: string): void => {
    setBusy(true);
    signInOnComputer(agent.id, { service })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <SettingsCard label={s.apps} className="ag-apps-card">
      {apps.phase === 'error' && <p className="ag-detail-note">{apps.error}</p>}
      {all.length > 0 && <p className="ag-detail-note">{e.onlySwitchedOn}</p>}
      {all.length > FILTER_FROM && (
        <SearchField
          fieldClassName="ag-apps-filter"
          aria-label={w.search}
          placeholder={w.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {sites.map((app) => (
        <SiteSignInRow key={app.id} agent={agent} app={app} />
      ))}
      {shared.map((app) => {
        // An app signed in with its own account says when it cannot be used right now.
        const state = app.signIn?.state ?? null;
        return (
          <SettingsRow
            key={app.id}
            className="ag-row-inline ag-app-row"
            leading={<AppTile name={app.name} service={serviceOf(app)} size={20} />}
            label={app.name}
            helper={
              // One line: where its sign-in stands when it cannot be used right now (as Settings
              // says it), otherwise what it lets the agent do.
              state !== null && state !== 'connected' ? (
                <AppState state={state} words={accountStateWords(app, w, e)} />
              ) : (
                lineOf(app, w, e)
              )
            }
          >
            {(labelId) => (
              <Switch
                labelledBy={labelId}
                checked={grantedTo(app, agent.id)}
                onCheckedChange={(on) =>
                  void host
                    .call('agents.grantApp', {
                      id: app.id,
                      grant: { kind: 'agent', agentId: agent.id },
                      granted: on,
                    })
                    .catch(fail)
                }
              />
            )}
          </SettingsRow>
        );
      })}
      {apps.phase === 'ready' && (
        <div className="ag-detail-block ag-detail-start ag-slot-actions">
          {unsigned.length > 0 && (
            // One menu for every site signed in to on this computer: the catalogue holds many.
            <Menu
              side="bottom"
              align="start"
              filter={unsigned.length > 10}
              filterLabel={w.search}
              trigger={
                <Button
                  size={28}
                  icon="log-in"
                  className="ag-slot-action"
                  loading={busy}
                  data-action="sign-in-site"
                >
                  {e.signInSite}
                </Button>
              }
            >
              {unsigned.map((entry) => (
                <MenuItem
                  key={entry.id}
                  leading={<AppTile name={entry.name} service={entry.id} size={20} />}
                  onSelect={() => signIn(entry.id)}
                >
                  {entry.name}
                </MenuItem>
              ))}
            </Menu>
          )}
          <Button
            size={28}
            icon="settings"
            className="ag-slot-action"
            onClick={() => openSettings('apps')}
          >
            {shared.length + mine.length === 0 ? s.appsConnect : s.appsManage}
          </Button>
        </div>
      )}
    </SettingsCard>
  );
}
