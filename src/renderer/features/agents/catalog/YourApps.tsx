/**
 * Your apps, the first part of Settings › Apps: one quiet row per app
 * connected, with its mark, its name and one line (where it stands, how many
 * tools it has, how many agents it reaches). A row opens the app's page,
 * where its actions are.
 */
import type { AppTest, ConnectedApp } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { confirm } from '../../../ui/ConfirmDialog';
import { Icon } from '../../../ui/Icon';
import { Spinner } from '../../../ui/Spinner';
import { fail } from '../actions';
import { siteOf } from '../sites';
import { useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { type EntryStrings, entryStrings } from './entries/strings';
import { AppTile, accountStateWords, fromOf, serviceOf, siteStateWords, titleOf } from './parts';
import { type AppsStrings, appsStrings } from './strings';
import { openAddedApp, openEntry } from './view';

/** Why the last test failed, in the page's language; an unknown cause keeps the engine's words. */
export function testWords(test: AppTest, s: AgentsStrings): string {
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

/** Removes an app the app holds (a sign-in, a key, a server), after the person confirms. */
export function removeApp(app: ConnectedApp, s: AppsStrings, after?: () => void): void {
  void confirm({
    title: s.removeTitle(app.name),
    body: s.removeBody,
    confirmLabel: s.remove,
    danger: true,
  }).then((yes) => {
    if (!yes) return;
    void host
      .call('agents.removeApp', { id: app.id })
      .then(() => after?.())
      .catch(fail);
  });
}

/** Signs a site out of an agent's computer: its sign-in is erased there, after the person confirms. */
export function signOutSite(app: ConnectedApp, agent: string, s: AppsStrings): void {
  void confirm({
    title: s.signOutTitle(app.name, agent),
    body: s.siteRemoveBody,
    confirmLabel: s.signOut,
    danger: true,
  }).then((yes) => {
    if (yes) void host.call('agents.removeApp', { id: app.id }).catch(fail);
  });
}

type Tone = 'quiet' | 'busy' | 'attention';

/** An app's one line, in words and quiet counts. */
function rowLine(
  app: ConnectedApp,
  agentName: string,
  s: AppsStrings,
  a: AgentsStrings,
  w: EntryStrings,
): { tone: Tone; words: string; counts: string[] } {
  const agents = app.grants.filter((grant) => grant.kind === 'agent').length;
  const tools = app.lastTest?.ok ? [s.tools(app.lastTest.tools.length)] : [];
  if (app.transport.kind === 'site') {
    const state = app.signIn?.state ?? 'failed';
    return {
      tone: state === 'connected' ? 'quiet' : state === 'signingIn' ? 'busy' : 'attention',
      words: siteStateWords(app, agentName, s),
      counts: [],
    };
  }
  if (app.transport.kind === 'http' || app.transport.kind === 'command') {
    const last = app.lastTest;
    if (last !== null && !last.ok)
      return { tone: 'attention', words: testWords(last, a), counts: [] };
    return { tone: 'quiet', words: s.connected, counts: [...tools, s.agents(agents)] };
  }
  const state = app.signIn?.state ?? 'failed';
  if (state === 'connected') {
    return { tone: 'quiet', words: s.connected, counts: [...tools, s.agents(agents)] };
  }
  return {
    tone: state === 'signingIn' ? 'busy' : 'attention',
    words: accountStateWords(app, s, w),
    counts: [],
  };
}

/** One app connected: its mark, its name, one line; pressing it opens its page. */
export function AppRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const a = useStrings(agentsStrings);
  const w = useStrings(entryStrings);
  const { agents } = useAgents();
  const service = serviceOf(app);
  const listed = service === null ? null : catalogApp(service);
  const site = siteOf(app);
  const agentName = agents.find((agent) => agent.id === site?.agentId)?.name ?? '';
  const line = rowLine(app, agentName, s, a, w);
  // A connector somebody else made says whose it is, in the page's language.
  const from = fromOf(app);
  const by = from === null || from.service ? null : w.moreBy(from.publisher);
  return (
    <li className="ag-app-item">
      <button
        type="button"
        className="ag-app"
        data-app={app.name}
        data-state={app.signIn?.state ?? undefined}
        data-kind={app.transport.kind}
        onClick={() => (listed === null ? openAddedApp(app.id) : openEntry(listed.id))}
      >
        <AppTile name={app.name} service={service} />
        <span className="ag-app-text">
          <span className="ag-app-name">{titleOf(app)}</span>
          <span className="ag-app-line" data-tone={line.tone}>
            {line.tone === 'busy' && <Spinner size={12} />}
            {line.tone === 'attention' && <Icon name="triangle-alert" size={12} />}
            <span>{line.words}</span>
            {(by === null ? line.counts : [by, ...line.counts]).map((count) => (
              <span key={count} className="ag-app-count">
                {count}
              </span>
            ))}
          </span>
        </span>
        <Icon name="chevron-right" size={14} className="ag-app-go" />
      </button>
    </li>
  );
}
