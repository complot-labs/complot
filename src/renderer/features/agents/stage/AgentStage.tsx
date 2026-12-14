/**
 * The agent's computer, large: the real page it works on, filling the room.
 * Above it, who it is and what state it is in, a row of its pages, and one
 * quiet row of the page's own controls that act only once the person has
 * taken the page over; under it, what the agent is doing, Take over, and a
 * field to talk to it without leaving. While the agent works the page is the
 * same real page the person gets on Take over, shown to be watched: their
 * pointer and keys do not reach it.
 */
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { Agent, AgentStatus } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Badge } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { copyText } from '../../../ui/CopyButton';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuItem } from '../../../ui/Menu';
import { MiddleTruncate } from '../../../ui/Row';
import { Spinner } from '../../../ui/Spinner';
import { BrowserView } from '../../browser/BrowserView';
import { views } from '../../browser/views';
import { Composer, type ComposerMessage } from '../../composer';
import { useHeaderNames } from '../../shell';
import { AgentFace } from '../AgentFace';
import { fail, sendToAgent, setPaused, updateAgent } from '../actions';
import { useApps } from '../apps';
import { chiefStrings } from '../chief/strings';
import { useControls } from '../controls';
import { headerState } from '../header-state';
import { useCoverUnderOverlays } from '../panel/overlays';
import { titleOf } from '../panel/pages';
import { listedSiteOf, pendingSignIn, siteName } from '../sites';
import { shownConversation, useAgents } from '../store';
import { agentsStrings } from '../strings';
import { profileOf, useActingPage, useAgentTabs } from '../tabs';
import { closeStage, openStage, shownPage, stageWords } from './stage';

// ---------------------------------------------------------------- title row

function StageHead({
  agent,
  status,
  holding,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  /** The person holds one of its pages: the pill says so, and the title row says nothing else. */
  readonly holding: boolean;
}) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  // The name is written here: the title bar's path does not write it again.
  useHeaderNames('agents');
  const state = headerState(status, s, language, holding);
  return (
    <header className="ag-cs-head ui-glass" data-weight="bar">
      <div className="ag-cs-who">
        <AgentFace agent={agent} status={status} size={24} hint="state" />
        <span className="ag-cs-name">{agent.name}</span>
        {state !== null && (
          <span className="ag-head-state" role="status" data-state={status?.state}>
            <Badge tone={state.tone}>{state.words}</Badge>
          </span>
        )}
      </div>
      <Button
        size={28}
        icon="message-square"
        className="ag-cs-back"
        data-action="back-to-chat"
        onClick={closeStage}
      >
        {s.backToChat}
      </Button>
    </header>
  );
}

// ---------------------------------------------------------------- page tabs

function StageTabs({
  agent,
  tabs,
  acting,
  shown,
  canOpen,
}: {
  readonly agent: Agent;
  readonly tabs: readonly BrowserTab[];
  /** The page the agent acts on in its turn. */
  readonly acting: string | null;
  readonly shown: BrowserTab;
  /** The person holds the page: they may open another. */
  readonly canOpen: boolean;
}) {
  const s = useStrings(agentsStrings);
  const row = useRef<HTMLDivElement>(null);
  /** The ends of the row with pages scrolled out behind them: those ends fade, no word is cut. */
  const [more, setMore] = useState('');
  // The row scrolls when the pages do not fit: the page shown is always in view.
  useEffect(() => {
    row.current
      ?.querySelector<HTMLElement>(`[data-tab="${shown.id}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [shown.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tabs' boxes are watched again when a page comes or goes
  useEffect(() => {
    const strip = row.current;
    if (strip === null) return;
    const read = (): void => {
      const start = strip.scrollLeft > 1;
      const end = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
      setMore(start && end ? 'start end' : start ? 'start' : end ? 'end' : '');
    };
    const watch = new ResizeObserver(read);
    watch.observe(strip);
    for (const tab of strip.children) watch.observe(tab);
    strip.addEventListener('scroll', read, { passive: true });
    read();
    return () => {
      watch.disconnect();
      strip.removeEventListener('scroll', read);
    };
  }, [tabs.length, canOpen]);
  const open = (): void => {
    host
      .call('browser.open', { profile: profileOf(agent.id), url: null })
      .then((tab) => host.call('browser.takeOver', { tabId: tab.id }))
      .then((tab) => openStage(agent.id, tab.id))
      .catch(fail);
  };
  return (
    <div
      ref={row}
      className="ag-cs-tabs"
      role="tablist"
      aria-label={s.pagesOf(agent.name)}
      data-more={more === '' ? undefined : more}
    >
      {tabs.map((tab) => {
        // The name its card gives it: a page has one name wherever it is shown.
        const named = titleOf(tab);
        const title = named ?? s.untitled;
        const driven = tab.id === acting && !tab.held;
        const mark = tab.request !== null ? 'warn' : driven ? 'busy' : null;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={tab.id === shown.id}
            className="ag-cs-tab"
            data-tab={tab.id}
            data-driven={driven ? '' : undefined}
            title={title}
            onClick={() => openStage(agent.id, tab.id)}
          >
            <span className="ag-cs-tab-icon">
              {tab.loading ? (
                <Spinner size={14} label={s.pageLoading} />
              ) : tab.favicon !== null ? (
                <img src={tab.favicon} alt="" width={14} height={14} draggable={false} />
              ) : (
                <Icon name="globe" size={14} />
              )}
            </span>
            <span className="ag-cs-tab-title" data-quiet={named === null ? '' : undefined}>
              {title}
            </span>
            {tab.held && <Icon name="hand" size={14} className="ag-cs-tab-held" />}
            {mark !== null && (
              <span
                className="ag-card-dot"
                data-tone={mark}
                role="img"
                aria-label={mark === 'warn' ? s.asksTakeOver : s.pageInUse}
              />
            )}
          </button>
        );
      })}
      {canOpen && (
        <IconButton label={s.newPage} icon="plus" size={24} data-action="new-page" onClick={open} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- page row

/**
 * The page's own controls. They act only while the person holds the page;
 * while the agent works they say where the page is and what it could do, and
 * are not buttons at all.
 */
function StageNav({ page }: { readonly page: BrowserTab }) {
  const s = useStrings(agentsStrings);
  const held = page.held;
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const go = (action: 'back' | 'forward' | 'reload' | 'stop'): void => {
    void host.call('browser.go', { tabId: page.id, action }).catch(fail);
  };
  const failed = page.crashed || (page.error !== null && !page.loading);
  const dot = page.loading ? 'busy' : failed ? 'bad' : 'ok';
  const address = page.url === 'about:blank' ? '' : page.url;

  // A new page, or the page handed back: the field shows the page's own address again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page or hold resets the field
  useEffect(() => setDraft(null), [page.id, held]);
  // An empty page the person opened asks where to go (a sign-in page is on its way instead).
  useEffect(() => {
    if (held && address === '' && page.signIn !== true) field.current?.focus();
  }, [held, address, page.signIn]);

  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      setDraft(null);
      return;
    }
    if (event.key !== 'Enter') return;
    const url = (draft ?? '').trim();
    if (url === '') return;
    setDraft(null);
    field.current?.blur();
    void host.call('browser.navigate', { tabId: page.id, url }).catch(fail);
  };

  const control = (
    icon: 'arrow-left' | 'arrow-right' | 'rotate-cw' | 'x',
    label: string,
    available: boolean,
    action: () => void,
    name: string,
  ) =>
    held ? (
      <IconButton
        key={name}
        label={label}
        icon={icon}
        size={24}
        disabled={!available}
        data-action={name}
        onClick={action}
      />
    ) : (
      // While the agent works it shows the state only: a quiet glyph, not a button.
      <span
        key={name}
        className="ag-cs-glyph"
        data-available={available ? '' : undefined}
        data-action={name}
        aria-hidden="true"
      >
        <Icon name={icon} size={14} />
      </span>
    );

  return (
    <div className="ag-cs-nav" data-held={held ? '' : undefined}>
      {control('arrow-left', s.goBack, page.canGoBack, () => go('back'), 'go-back')}
      {control('arrow-right', s.goForward, page.canGoForward, () => go('forward'), 'go-forward')}
      {page.loading
        ? control('x', s.stopLoading, true, () => go('stop'), 'stop')
        : control('rotate-cw', s.reloadPage, true, () => go('reload'), 'reload')}
      <div className="ag-cs-address" data-state={dot}>
        <span className="ag-card-dot" data-tone={dot} aria-hidden="true" />
        {held ? (
          <input
            ref={field}
            className="ag-cs-field"
            aria-label={s.pageAddress}
            spellCheck={false}
            value={draft ?? address}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.target.select()}
            onKeyDown={onKey}
          />
        ) : (
          <span className="ag-cs-url" role="note" aria-label={s.pageAddress}>
            <MiddleTruncate text={address || s.emptyPage} keep={24} />
          </span>
        )}
      </div>
      <Menu
        side="bottom"
        align="end"
        trigger={
          <IconButton label={s.pageMenu} icon="ellipsis" size={24} data-action="page-menu" />
        }
      >
        <MenuItem icon="copy" onSelect={() => void copyText(page.url)}>
          {s.copyAddress}
        </MenuItem>
        {/^https?:\/\//i.test(page.url) && (
          <MenuItem
            icon="external-link"
            onSelect={() => window.open(page.url, '_blank', 'noopener,noreferrer')}
          >
            {s.openInBrowser}
          </MenuItem>
        )}
      </Menu>
    </div>
  );
}

// ------------------------------------------------------------- what it does

function StagePill({
  agent,
  status,
  page,
  acting,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  readonly page: BrowserTab;
  readonly acting: string | null;
}) {
  const s = useStrings(agentsStrings);
  const apps = useApps();
  const [busy, setBusy] = useState(false);
  const call = (run: Promise<unknown>): void => {
    setBusy(true);
    run.catch(fail).finally(() => setBusy(false));
  };
  // A page the person signs in on, one pill however it was opened (Settings or an agent's ask):
  // a listed service names itself and, when it names its signed-in address, knows from its page
  // when it is signed in; any other site, and a listed one that names none, asks the person
  // once, after Hand back, whether they did.
  const signingIn = page.held && page.signIn === true;
  const pending = signingIn ? pendingSignIn(apps.apps, page.id) : null;
  const byPage = pending !== null && listedSiteOf(pending)?.signedIn != null;
  const [asking, setAsking] = useState(false);
  const confirming = asking && signingIn && !byPage;
  useEffect(() => {
    if (!signingIn) setAsking(false);
  }, [signingIn]);
  const asked = !page.held && page.request !== null;
  // Asked, the reason is the whole line: Take over beside it already says what is asked.
  const reason = page.request?.reason.trim() ?? '';
  const words = confirming
    ? s.signedInAsk(pending?.name ?? siteName(page.url, apps.apps))
    : pending !== null
      ? pending.signIn?.state === 'connected'
        ? s.signedInTo(pending.name)
        : s.signInThenHandBackTo(pending.name)
      : signingIn
        ? s.signInThenHandBack
        : asked && reason !== ''
          ? reason
          : stageWords(page, acting, status, s);
  const finish = (signedIn: boolean): void =>
    call(host.call('agents.finishSiteSignIn', { tabId: page.id, signedIn }));
  return (
    <div
      className="ag-cs-pill ui-glass"
      role="status"
      data-held={page.held ? '' : undefined}
      data-asks={asked ? '' : undefined}
      data-sign-in={signingIn ? '' : undefined}
    >
      <AgentFace agent={agent} status={status} size={20} hint={false} />
      <span className="ag-cs-pill-words">{words}</span>
      {confirming ? (
        // Any other site: kept on the agent's computer only when the person says they signed in.
        <>
          <Button
            size={28}
            variant="primary"
            loading={busy}
            data-action="signed-in-yes"
            onClick={() => finish(true)}
          >
            {s.yes}
          </Button>
          <Button size={28} loading={busy} data-action="signed-in-no" onClick={() => finish(false)}>
            {s.no}
          </Button>
        </>
      ) : page.held ? (
        <Button
          size={28}
          variant="primary"
          loading={busy}
          data-action="hand-back"
          onClick={() =>
            byPage
              ? finish(false)
              : signingIn
                ? setAsking(true)
                : call(host.call('browser.handBack', { tabId: page.id, note: null }))
          }
        >
          {s.handBack}
        </Button>
      ) : (
        <>
          {asked && (
            <Button
              size={28}
              onClick={() => call(host.call('browser.dismissRequest', { tabId: page.id }))}
            >
              {s.notNow}
            </Button>
          )}
          <Button
            size={28}
            variant={asked ? 'primary' : 'outline'}
            icon="hand"
            loading={busy}
            data-action="take-over"
            onClick={() => call(host.call('browser.takeOver', { tabId: page.id }))}
          >
            {s.takeOver}
          </Button>
        </>
      )}
    </div>
  );
}

/** The conversation's own field, under the page: what is sent goes to the same conversation. */
function StageComposer({
  agent,
  holding,
}: {
  readonly agent: Agent;
  /** The person holds one of its pages: its turn waits on them, so there is nothing to stop. */
  readonly holding: boolean;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const state = useAgents();
  const thread = shownConversation(state, agent)?.thread ?? null;
  const threadId = thread?.id ?? null;
  const provider = state.providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.state === 'ready' ? provider.id : null, agent.controls);
  const send = useCallback(
    (message: ComposerMessage) => sendToAgent(agent.id, threadId, message.text, message.whenBusy),
    [agent.id, threadId],
  );
  const stop = useCallback(() => {
    if (threadId === null) return;
    return host.call('sessions.interrupt', { threadId }).catch(fail);
  }, [threadId]);
  if (agent.paused) {
    return (
      <div className="ag-paused ui-glass" role="status">
        <span>{s.pausedLine(agent.name)}</span>
        <Button
          size={28}
          variant="outline"
          icon="play"
          data-action="resume"
          onClick={() => void setPaused(agent, false)}
        >
          {s.resume}
        </Button>
      </div>
    );
  }
  return (
    <Composer
      presentation="pill"
      threadId={`${agent.id}:stage`}
      providers={state.providers}
      providerId={thread?.providerId ?? agent.providerId}
      controls={reading.controls ?? []}
      onControlChange={(id, value) => void updateAgent(agent.id, { controls: { [id]: value } })}
      state={thread?.state ?? 'idle'}
      started={threadId !== null}
      onSend={send}
      {...(holding ? {} : { onStop: stop })}
      placeholder={agent.primary ? c.handTo(agent.name) : s.messageTo(agent.name)}
    />
  );
}

// ------------------------------------------------------------------- stage

export function AgentStage({ agent, tabId }: { readonly agent: Agent; readonly tabId: string }) {
  const { statuses } = useAgents();
  const status = statuses[agent.id];
  const { tabs, phase } = useAgentTabs(agent.id);
  const acting = useActingPage(agent.id, tabs);
  const page = shownPage(tabs, tabId);
  const pageId = page?.id ?? null;
  const holding = tabs.some((tab) => tab.held);

  // The page it showed closed: the room follows to the one it shows now; with none left, the
  // conversation comes back.
  useEffect(() => {
    if (phase !== 'ready') return;
    if (pageId === null) closeStage();
    else if (pageId !== tabId) openStage(agent.id, pageId);
  }, [phase, pageId, tabId, agent.id]);
  // The real page is drawn over the app: anything of the app's own that floats asks it to step
  // back to a still image while it is there.
  useCoverUnderOverlays(page !== null);
  // Handed over to sign in, the keyboard is in the page, where the person types next.
  const signInPage = page?.held === true && page.signIn === true && page.url !== 'about:blank';
  useEffect(() => {
    if (!signInPage || pageId === null) return;
    (document.activeElement as HTMLElement | null)?.blur();
    views.send({ type: 'focus', tabId: pageId });
  }, [signInPage, pageId]);

  return (
    <div className="ag-cs" data-agent={agent.id} data-tab={pageId ?? undefined}>
      <StageHead agent={agent} status={status} holding={holding} />
      {page !== null && (
        <>
          <StageTabs agent={agent} tabs={tabs} acting={acting} shown={page} canOpen={page.held} />
          <StageNav page={page} />
          <div className="ag-cs-page">
            <BrowserView
              key={page.id}
              tabId={page.id}
              readOnly={!page.held}
              addressShown
              className="ag-cs-real"
            />
          </div>
          <div className="ag-cs-dock">
            <StagePill agent={agent} status={status} page={page} acting={acting} />
            <StageComposer agent={agent} holding={holding} />
          </div>
        </>
      )}
    </div>
  );
}
