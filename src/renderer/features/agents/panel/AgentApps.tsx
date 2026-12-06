/**
 * The apps an agent may use: every connected app is on for every agent unless
 * it is turned off here. Each row says what the app lets the agent do.
 */
import type { Agent, ConnectedApp } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Switch } from '../../../ui/Switch';
import { openSettings } from '../../settings/dialog-store';
import { fail } from '../actions';
import { useApps } from '../apps';
import { AppTile, lineOf, serviceOf } from '../catalog/AppsPage';
import { appsStrings } from '../catalog/strings';
import { agentsStrings } from '../strings';

const grantedTo = (app: ConnectedApp, agentId: string): boolean =>
  app.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agentId);

export function AgentAppsCard({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(appsStrings);
  const apps = useApps();
  return (
    <SettingsCard label={s.apps} className="ag-apps-card">
      {apps.phase === 'error' && <p className="ag-detail-note">{apps.error}</p>}
      {apps.apps.map((app) => {
        // An app signed in with an account says when it cannot be used right now.
        const state = app.signIn?.state ?? null;
        const unusable =
          state === 'lapsed'
            ? w.lapsed
            : state === 'failed' || state === 'signingIn'
              ? w.notSignedIn
              : null;
        return (
          <SettingsRow
            key={app.id}
            className="ag-row-inline"
            leading={<AppTile name={app.name} service={serviceOf(app)} size={20} />}
            label={app.name}
            helper={
              <>
                {lineOf(app, w)}
                {unusable !== null && <span className="ag-missing">{unusable}</span>}
              </>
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
        <div className="ag-detail-block ag-detail-start">
          <Button size={28} icon="settings" onClick={() => openSettings('apps')}>
            {apps.apps.length === 0 ? s.appsConnect : s.appsManage}
          </Button>
        </div>
      )}
    </SettingsCard>
  );
}
