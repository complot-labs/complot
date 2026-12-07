/**
 * The agent's browser, shown without a browser's frame: one card per page it
 * has open (a picture of the page, its title, where it is), and a card opened
 * large with one line for its address and the one thing to do with it, take
 * the page over or hand it back.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import type { BrowserTab as Page } from '../../../../shared/browser';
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
import { ScrollArea } from '../../../ui/ScrollArea';
import { Tooltip } from '../../../ui/Tooltip';
import { AgentPreview } from '../../browser/AgentPreview';
import { BrowserView } from '../../browser/BrowserView';
import { failureOf, failureWords } from '../../browser/failure';
import { PageThumb } from '../../browser/PageThumb';
import { browserViewStrings } from '../../browser/strings';
import { useSectionVisible } from '../../shell';
import { fail, updateAgent } from '../actions';
import { clock } from '../format';
import { useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { useAgentTabs } from '../tabs';
import { actionWords } from '../tool-words';
import { useCoverUnderOverlays } from './overlays';
import { type PageCard, pageCards, pageInFront } from './pages';

/** The widest the panel is asked to be; the frame keeps what the conversation needs. */
const WIDE = 4096;

/** In the panel's head: widens the panel to most of the window (a sign-in needs room) and back. */
export function BrowserTools() {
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

// ------------------------------------------------------------------ activity

const OUTCOME_WORDS = {
  ok: 'outcomeOk',
  error: 'outcomeError',
  denied: 'outcomeDenied',
  cancelled: 'outcomeCancelled',
} as const satisfies Record<ToolActivity['outcome'], keyof AgentsStrings>;

const ACTIVITY_KEPT = 60;

/** What the agent did in its browser, newest first. Read only while it is open. */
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

// --------------------------------------------------------------------- cards

/** What stands in a card's picture when there is no page to show. */
function CardMark({ card }: { readonly card: PageCard }) {
  const v = useStrings(browserViewStrings);
  if (card.state === 'failed' && card.error !== null) {
    return (
      <span className="ag-card-mark" data-tone="bad">
        <Icon name="circle-alert" size={16} />
        <span>{failureWords(failureOf(card.error).kind, v)}</span>
      </span>
    );
  }
  if (card.state === 'crashed') {
    return (
      <span className="ag-card-mark" data-tone="bad">
        <Icon name="circle-alert" size={16} />
      </span>
    );
  }
  return null;
}

function PageCardView({
  card,
  seen,
  onOpen,
}: {
  readonly card: PageCard;
  /** The tab is on screen: its pictures are kept current. */
  readonly seen: boolean;
  readonly onOpen: (tabId: string) => void;
}) {
  const s = useStrings(agentsStrings);
  const v = useStrings(browserViewStrings);
  const broken = card.state === 'failed' || card.state === 'crashed';
  const title = broken
    ? card.state === 'crashed'
      ? v.crashed
      : v.pageFailed
    : (card.title ?? s.untitled);
  const where =
    card.state === 'asks'
      ? s.asksTakeOver
      : card.state === 'held'
        ? s.youAreInControl
        : card.host === ''
          ? s.emptyPage
          : card.host;
  // One quiet mark, in a state color only where the state means something to the person.
  const mark =
    card.state === 'asks' ? 'warn' : card.state === 'held' || card.driven ? 'busy' : null;
  return (
    <button
      type="button"
      className="ag-card"
      data-state={card.state}
      data-driven={card.driven ? '' : undefined}
      data-tab={card.id}
      onClick={() => onOpen(card.id)}
    >
      <span className="ag-card-shot">
        {!broken && <PageThumb tabId={card.id} active={seen} className="ag-card-thumb" />}
        <CardMark card={card} />
        {card.state === 'asleep' && (
          <Tooltip label={s.asleep}>
            <span className="ag-card-rest" role="img" aria-label={s.asleep}>
              <Icon name="moon" size={14} />
            </span>
          </Tooltip>
        )}
      </span>
      <span className="ag-card-title" data-quiet={card.title === null && !broken ? '' : undefined}>
        {title}
      </span>
      <span className="ag-card-where">
        {mark !== null && (
          <span
            className="ag-card-dot"
            data-tone={mark}
            role="img"
            aria-label={card.driven ? s.pageInUse : where}
          />
        )}
        <span className="ag-card-host">{where}</span>
      </span>
    </button>
  );
}

function PageCards({
  agent,
  tabs,
  onOpen,
}: {
  readonly agent: Agent;
  readonly tabs: readonly Page[];
  readonly onOpen: (tabId: string) => void;
}) {
  const s = useStrings(agentsStrings);
  const seen = useSectionVisible('agents');
  const cards = pageCards(tabs);
  return (
    <div className="ag-browser">
      <ScrollArea className="ag-cards-scroll" label={s.pageTabs}>
        <ul className="ag-cards" aria-label={s.pageTabs}>
          {cards.map((card) => (
            <li key={card.id}>
              <PageCardView card={card} seen={seen} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      </ScrollArea>
      <ActivityList agentId={agent.id} />
    </div>
  );
}

// ---------------------------------------------------------------- one page large

function PageLarge({
  agent,
  page,
  onBack,
}: {
  readonly agent: Agent;
  readonly page: Page;
  readonly onBack: () => void;
}) {
  const s = useStrings(agentsStrings);
  const v = useStrings(browserViewStrings);
  const [busy, setBusy] = useState(false);
  const [card] = pageCards([page]);
  const call = (run: Promise<unknown>): void => {
    setBusy(true);
    run.catch(fail).finally(() => setBusy(false));
  };
  const address = card?.address || s.emptyPage;
  const broken = card?.state === 'failed' || card?.state === 'crashed';

  return (
    <div className="ag-page" data-held={page.held ? '' : undefined} data-tab={page.id}>
      <div className="ag-page-line">
        {page.held ? (
          <span className="ag-page-control">
            <Icon name="hand" size={14} />
            <span>{s.youAreInControl}</span>
          </span>
        ) : (
          <IconButton
            label={s.allPages}
            icon="arrow-left"
            data-action="back-to-pages"
            onClick={onBack}
          />
        )}
        <span className="ag-page-address" role="note" aria-label={s.pageAddress}>
          <MiddleTruncate text={address} keep={24} />
        </span>
        {page.held ? (
          <Button
            size={28}
            variant="primary"
            loading={busy}
            data-action="hand-back"
            onClick={() => call(host.call('browser.handBack', { tabId: page.id, note: null }))}
          >
            {s.handBack}
          </Button>
        ) : (
          <Button
            size={28}
            variant={page.request !== null ? 'primary' : 'outline'}
            icon="hand"
            loading={busy}
            data-action="take-over"
            onClick={() => call(host.call('browser.takeOver', { tabId: page.id }))}
          >
            {s.takeOver}
          </Button>
        )}
      </div>
      {!page.held && page.request !== null && (
        <div className="ag-asks" role="status">
          {/* Who asks over why, as one block: the answer stands beside it, never alone. */}
          <span className="ag-asks-text">
            <span className="ag-asks-who">{s.takeOverTitle(agent.name)}</span>
            <span className="ag-asks-why">{page.request.reason}</span>
          </span>
          <Button
            size={24}
            onClick={() => call(host.call('browser.dismissRequest', { tabId: page.id }))}
          >
            {s.notNow}
          </Button>
        </div>
      )}
      <div className="ag-page-body">
        {page.held ? (
          <BrowserView tabId={page.id} addressShown className="ag-page-real" />
        ) : broken && card !== undefined ? (
          <EmptyState
            icon="circle-alert"
            title={card.state === 'crashed' ? v.crashed : v.pageFailed}
            {...(card.error !== null && card.state === 'failed'
              ? { line: failureWords(failureOf(card.error).kind, v) }
              : {})}
          />
        ) : (
          <AgentPreview key={page.id} agentId={agent.id} tabId={page.id} shape="page" />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------- tab

export function BrowserTab({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { statuses } = useAgents();
  const status = statuses[agent.id];
  const { tabs, phase, error } = useAgentTabs(agent.id);
  const [opened, setOpened] = useState<string | null>(null);
  const [leftRequestAt, setLeftRequestAt] = useState<number | null>(null);
  const front = pageInFront(tabs, opened, leftRequestAt);
  useCoverUnderOverlays(front?.held === true);

  const ability = status?.abilities.find((entry) => entry.id === 'browser');
  if (!agent.tools.browser) {
    return (
      <EmptyState
        icon="globe"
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
    return <EmptyState icon="globe" line={s.noBrowser(reason)} />;
  }
  if (phase === 'loading') return null;
  if (front !== null) {
    return (
      <PageLarge
        agent={agent}
        page={front}
        onBack={() => {
          setOpened(null);
          if (front.request !== null) setLeftRequestAt(front.request.at);
        }}
      />
    );
  }
  if (tabs.length === 0) {
    // A paused agent takes no messages: there is nothing to ask it.
    return (
      <EmptyState icon="globe" line={agent.paused ? s.nothingOpen : s.askToOpen(agent.name)} />
    );
  }
  return <PageCards agent={agent} tabs={tabs} onOpen={setOpened} />;
}
