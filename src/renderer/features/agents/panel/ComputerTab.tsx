/** The agent's computer: a window into its own browser, and the way to take the page and hand it back. */
import { useEffect, useMemo, useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import type { ToolActivity } from '../../../../shared/tools';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button } from '../../../ui/Button';
import { Collapsible } from '../../../ui/Collapsible';
import { EmptyState } from '../../../ui/EmptyState';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { MiddleTruncate } from '../../../ui/Row';
import { AgentPreview } from '../../browser/AgentPreview';
import { BrowserView } from '../../browser/BrowserView';
import { fail, updateAgent } from '../actions';
import { agentColor } from '../colors';
import { clock } from '../format';
import { useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { mainTab, useAgentTabs } from '../tabs';
import { actionWords } from '../tool-words';
import { useCoverUnderOverlays } from './overlays';
import { Wallpaper } from './Wallpaper';

/** The widest the panel is asked to be; the frame keeps what the conversation needs. */
const WIDE = 4096;

/** In the panel's head: widens the panel to most of the window (a sign-in needs room) and back. */
export function ComputerTools() {
  const s = useStrings(agentsStrings);
  const width = useSetting('workspace.panelWidth');
  const wide = width >= WIDE;
  return (
    <IconButton
      label={wide ? s.narrow : s.widen}
      icon={wide ? 'minimize' : 'maximize'}
      pressed={wide}
      data-control="widen"
      onClick={() => void setSetting('workspace.panelWidth', wide ? 0 : WIDE)}
    />
  );
}

/** The live preview of a page that is awake. */
function LivePreview({ agentId, tabId }: { readonly agentId: string; readonly tabId: string }) {
  return (
    <div className="ag-screen-live">
      <AgentPreview agentId={agentId} tabId={tabId} />
    </div>
  );
}

const OUTCOME_WORDS = {
  ok: 'outcomeOk',
  error: 'outcomeError',
  denied: 'outcomeDenied',
  cancelled: 'outcomeCancelled',
} as const satisfies Record<ToolActivity['outcome'], keyof AgentsStrings>;

const ACTIVITY_KEPT = 60;

/** What the agent did in its browser, newest first. */
function ActivityList({ agentId }: { readonly agentId: string }) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const { conversations } = useAgents();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<readonly ToolActivity[]>([]);
  const keys = useMemo(
    () => (conversations[agentId] ?? []).map((entry) => `thread:${entry.thread.id}`),
    [conversations, agentId],
  );
  const joined = keys.join(' ');

  useEffect(() => {
    if (!open) return;
    const sessions = joined === '' ? [] : joined.split(' ');
    let live = true;
    void Promise.all(
      sessions.map((sessionKey) =>
        host
          .call('tools.activity', { sessionKey, limit: ACTIVITY_KEPT, beforeId: null })
          .catch(() => [] as readonly ToolActivity[]),
      ),
    ).then((pages) => {
      if (!live) return;
      setList(
        pages
          .flat()
          .filter((entry) => entry.toolset === 'browser')
          .sort((a, b) => b.id - a.id)
          .slice(0, ACTIVITY_KEPT),
      );
    });
    const off = host.on('tools.activity', (entry) => {
      if (entry.toolset !== 'browser' || !sessions.includes(entry.sessionKey)) return;
      setList((before) => [entry, ...before].slice(0, ACTIVITY_KEPT));
    });
    return () => {
      live = false;
      off();
    };
  }, [open, joined]);

  return (
    <Collapsible title={s.activity} open={open} onOpenChange={setOpen} className="ag-acts">
      {list.length === 0 ? (
        <p className="ag-acts-empty">{s.activityEmpty}</p>
      ) : (
        <ol className="ag-acts-list">
          {list.map((entry) => (
            <li key={entry.id} className="ag-act" data-outcome={entry.outcome}>
              <time dateTime={new Date(entry.at).toISOString()}>{clock(entry.at, language)}</time>
              <span className="ag-act-tool" title={entry.tool}>
                {actionWords(entry.tool, s)}
              </span>
              {/* An address keeps both ends: where it went is often at its end. */}
              <MiddleTruncate text={entry.target ?? ''} className="ag-act-target" />
              <span className="ag-act-outcome" title={entry.error ?? undefined}>
                {s[OUTCOME_WORDS[entry.outcome]]}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Collapsible>
  );
}

function PageStrip({
  tabs,
  shown,
  onPick,
}: {
  readonly tabs: readonly BrowserTab[];
  readonly shown: string;
  readonly onPick: (tabId: string) => void;
}) {
  const s = useStrings(agentsStrings);
  return (
    <fieldset className="ag-pages" aria-label={s.pageTabs}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className="ag-page"
          aria-pressed={tab.id === shown}
          onClick={() => onPick(tab.id)}
        >
          {tab.favicon !== null ? (
            <img src={tab.favicon} alt="" width={14} height={14} />
          ) : (
            <Icon name="globe" size={14} />
          )}
          <span>{tab.title.trim() || s.untitled}</span>
        </button>
      ))}
    </fieldset>
  );
}

export function ComputerTab({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { statuses } = useAgents();
  const status = statuses[agent.id];
  const { tabs, phase, error } = useAgentTabs(agent.id);
  const [picked, setPicked] = useState<string | null>(null);
  const [woken, setWoken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const held = tabs.find((entry) => entry.held) ?? null;
  const tab =
    held ?? tabs.find((entry) => entry.id === picked) ?? mainTab(tabs, status?.tabId ?? null);
  useCoverUnderOverlays(tab?.held === true);

  const ability = status?.abilities.find((entry) => entry.id === 'browser');
  if (!agent.tools.browser) {
    return (
      <EmptyState
        icon="monitor"
        line={s.browserOff}
        action={
          <Button
            size={28}
            variant="outline"
            onClick={() => void updateAgent(agent.id, { tools: { browser: true } })}
          >
            {s.turnOnBrowser}
          </Button>
        }
      />
    );
  }
  if (phase === 'error' || (ability !== undefined && !ability.available)) {
    const reason = error ?? ability?.reason ?? '';
    return <EmptyState icon="monitor" line={s.noBrowser(reason)} />;
  }
  if (tab === null) {
    return (
      <div className="ag-computer">
        <div className="ag-screen" data-rest="">
          <Wallpaper seed={agent.id} color={agentColor(agent.color)} />
          {phase !== 'loading' && (
            <div className="ag-rest ui-glass" role="status">
              <Icon name="monitor" size={14} />
              {/* A paused agent takes no messages: there is nothing to ask it. */}
              <span>{agent.paused ? s.nothingOpen : s.askToOpen(agent.name)}</span>
            </div>
          )}
        </div>
        <ActivityList agentId={agent.id} />
      </div>
    );
  }

  const call = (run: Promise<unknown>): void => {
    setBusy(true);
    run.catch(fail).finally(() => setBusy(false));
  };
  const working = (status?.running ?? 0) > 0 && status?.threadId != null;
  const asleep = tab.asleep && woken !== tab.id && !tab.held;

  return (
    <div className="ag-computer" data-held={tab.held ? '' : undefined}>
      {tab.held ? (
        <div className="ag-control-bar" role="status">
          <Icon name="hand" size={14} />
          <span className="ag-control-words">{s.youAreInControl}</span>
          <Button
            size={24}
            variant="primary"
            loading={busy}
            data-action="hand-back"
            onClick={() => call(host.call('browser.handBack', { tabId: tab.id, note: null }))}
          >
            {s.handBack}
          </Button>
        </div>
      ) : (
        <div className="ag-page-bar">
          <div className="ag-page-where">
            <span className="ag-page-title">{tab.title.trim() || s.untitled}</span>
            <span className="ag-page-url">{tab.url}</span>
          </div>
          {working && (
            <Button
              size={24}
              icon="circle-stop"
              data-action="stop"
              onClick={() => {
                const threadId = status?.threadId;
                if (threadId != null) call(host.call('sessions.interrupt', { threadId }));
              }}
            >
              {s.stopBrowser}
            </Button>
          )}
          <Button
            size={24}
            variant={tab.request !== null ? 'primary' : 'outline'}
            icon="hand"
            loading={busy}
            data-action="take-over"
            onClick={() => call(host.call('browser.takeOver', { tabId: tab.id }))}
          >
            {s.takeOver}
          </Button>
        </div>
      )}
      {!tab.held && tabs.length > 1 && <PageStrip tabs={tabs} shown={tab.id} onPick={setPicked} />}
      {!tab.held && tab.request !== null && (
        <div className="ag-asks" role="status">
          {/* Who asks over why, as one block: the answer stands beside it, never alone. */}
          <span className="ag-asks-text">
            <span className="ag-asks-who">{s.takeOverTitle(agent.name)}</span>
            <span className="ag-asks-why">{tab.request.reason}</span>
          </span>
          <Button
            size={24}
            onClick={() => call(host.call('browser.dismissRequest', { tabId: tab.id }))}
          >
            {s.notNow}
          </Button>
        </div>
      )}
      <div className="ag-screen" data-asleep={asleep ? '' : undefined}>
        {tab.held ? (
          <BrowserView tabId={tab.id} className="ag-screen-real" />
        ) : asleep ? (
          <>
            <Wallpaper seed={agent.id} color={agentColor(agent.color)} />
            <div className="ag-rest ui-glass" role="status">
              <Icon name="moon" size={14} />
              <span>{s.asleep}</span>
              <Button size={24} data-action="wake" onClick={() => setWoken(tab.id)}>
                {s.wake}
              </Button>
            </div>
          </>
        ) : (
          <LivePreview key={tab.id} agentId={agent.id} tabId={tab.id} />
        )}
      </div>
      {!tab.held && <ActivityList agentId={agent.id} />}
    </div>
  );
}
