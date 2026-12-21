/**
 * What to do with an app once it is connected: three things to ask an agent
 * with it, each sent by one press as it reads, and the one thing the agent can
 * keep an eye on. The press switches the app on for that agent when it was
 * not, sends the words, and shows the conversation they went to.
 */
import { useState } from 'react';
import type { Agent, ConnectedApp } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { Select } from '../../../ui/Select';
import { Spinner } from '../../../ui/Spinner';
import { closeSettings } from '../../settings/dialog-store';
import { shell } from '../../shell';
import { fail, sendToAgent } from '../actions';
import { siteOf } from '../sites';
import { focusDetails, selectAgent, useAgents } from '../store';
import { asksFor } from './asks/families';
import { askStrings } from './asks/strings';
import { serviceOf, titleOf } from './parts';

const reaches = (app: ConnectedApp, agentId: string): boolean =>
  app.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agentId);

/** Gives the app to the agent when it has not got it. */
async function give(app: ConnectedApp, agent: Agent): Promise<void> {
  if (siteOf(app) !== null || (reaches(app, agent.id) && agent.tools.apps)) return;
  await host.call('agents.grantApp', {
    id: app.id,
    grant: { kind: 'agent', agentId: agent.id },
    granted: true,
  });
}

/** Shows the agent the words went to; `watchId`: with the watch just made in its details. */
function show(agent: Agent, watchId: string | null): void {
  closeSettings();
  shell.showSection('agents');
  selectAgent(agent.id);
  if (watchId !== null) focusDetails('watches', watchId);
}

/**
 * Has the agent keep an eye on the app: mail by the app's own watch, whose id
 * comes back to be shown; anything else is asked of the agent, which knows the
 * app's tools and sets the watch up in the conversation.
 */
async function watch(app: ConnectedApp, agent: Agent, words: string): Promise<string | null> {
  await give(app, agent);
  const service = serviceOf(app);
  const mail = service !== null && catalogApp(service)?.watchable === true;
  if (mail && siteOf(app) === null) {
    const made = await host.call('agents.createWatch', {
      agentId: agent.id,
      kind: 'app',
      appId: app.id,
      instruction: words,
      everySeconds: 60,
    });
    return made.id;
  }
  await sendToAgent(agent.id, null, words);
  return null;
}

export function AskWith({ apps }: { readonly apps: readonly ConnectedApp[] }) {
  const w = useStrings(askStrings);
  const { agents } = useAgents();
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const first = apps[0];
  // A site is its agent's alone; anything else can be given to any agent.
  const able = agents.filter((agent) =>
    apps.some((app) => {
      const site = siteOf(app);
      return site === null || site.agentId === agent.id;
    }),
  );
  if (first === undefined || able.length === 0) return null;
  const agent =
    able.find((one) => one.id === chosen) ??
    able.find((one) => apps.some((app) => reaches(app, one.id))) ??
    able.find((one) => one.primary) ??
    able[0];
  if (agent === undefined) return null;
  const app =
    apps.find((one) => siteOf(one) === null) ??
    apps.find((one) => siteOf(one)?.agentId === agent.id) ??
    first;
  const { asks, watch: eye } = asksFor(serviceOf(app), titleOf(app), w);
  const press = (words: string, work: () => Promise<string | null>): void => {
    if (busy !== null) return;
    setBusy(words);
    work()
      .then((watchId) => show(agent, watchId))
      .catch(fail)
      .finally(() => setBusy(null));
  };
  const row = (words: string, glyph: 'arrow-up' | 'eye', work: () => Promise<string | null>) => (
    <li key={words}>
      <button
        type="button"
        className="ag-ask"
        data-action={glyph === 'eye' ? 'watch-with' : 'ask-with'}
        aria-busy={busy === words}
        onClick={() => press(words, work)}
      >
        <span className="ag-ask-text">{words}</span>
        {busy === words ? <Spinner size={14} /> : <Icon name={glyph} size={14} />}
      </button>
    </li>
  );
  return (
    <section className="ag-page-step" data-block="ask" aria-label={w.askTo(agent.name)}>
      <span className="ag-ask-head">
        <h4 className="ag-page-label">{able.length === 1 ? w.askTo(agent.name) : w.ask}</h4>
        {able.length > 1 && (
          <Select
            look="chevron"
            size={28}
            label={w.askWho}
            value={agent.id}
            onValueChange={setChosen}
            options={able.map((one) => ({ value: one.id, label: one.name }))}
          />
        )}
      </span>
      <div className="ui-settings-card ag-page-card">
        <ul className="ag-ask-list">
          {asks.map((words) =>
            row(words, 'arrow-up', async () => {
              await give(app, agent);
              await sendToAgent(agent.id, null, words);
              return null;
            }),
          )}
          {eye !== null && agent.tools.routines && row(eye, 'eye', () => watch(app, agent, eye))}
        </ul>
      </div>
    </section>
  );
}
