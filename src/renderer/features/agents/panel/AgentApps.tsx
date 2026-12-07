/**
 * The apps an agent may use: every connected app is on for every agent unless
 * it is turned off here. Each row says what the app lets the agent do or,
 * when it cannot be used right now, where its sign-in stands instead, in the
 * same words and colour as Settings › Apps. Sites signed in to on this agent's
 * computer are listed too: they are this agent's alone, so they have no switch.
 */
import { useState } from 'react';
import type { Agent, ConnectedApp } from '../../../../shared/agents';
import { APP_CATALOG } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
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
import { appsStrings } from '../catalog/strings';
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
          loading={busy}
          data-action="sign-out"
          onClick={() => run(host.call('agents.signOutSite', { id: app.id }))}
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

export function AgentAppsCard({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(appsStrings);
  const apps = useApps();
  const [busy, setBusy] = useState<string | null>(null);
  // Another agent's sign-ins are its own: they are not listed here.
  const mine = apps.apps.filter((app) => siteOf(app)?.agentId === agent.id);
  const shared = apps.apps.filter((app) => siteOf(app) === null);
  const unsigned = APP_CATALOG.filter(
    (entry) => entry.site !== undefined && !mine.some((app) => siteOf(app)?.service === entry.id),
  );
  return (
    <SettingsCard label={s.apps} className="ag-apps-card">
      {apps.phase === 'error' && <p className="ag-detail-note">{apps.error}</p>}
      {mine.map((app) => (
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
                <AppState state={state} words={accountStateWords(app, w)} />
              ) : (
                lineOf(app, w)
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
          {unsigned.map((entry) => (
            <Button
              key={entry.id}
              size={28}
              icon="log-in"
              className="ag-slot-action"
              loading={busy === entry.id}
              data-action="sign-in-site"
              data-service={entry.id}
              onClick={() => {
                setBusy(entry.id);
                signInOnComputer(agent.id, { service: entry.id })
                  .catch(fail)
                  .finally(() => setBusy(null));
              }}
            >
              {w.signInTo(entry.name)}
            </Button>
          ))}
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
