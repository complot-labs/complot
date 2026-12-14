/**
 * The agent's computer, large: the real page it works on, filling the room.
 * Above it, who it is (its face moves with its state; the pill under the page
 * says the state, once), a row of its pages, and one
 * quiet row of the page's own controls that act only once the person has
 * taken the page over; under it, what the agent is doing, Take over, and a
 * field to talk to it without leaving. While the agent works the page is the
 * same real page the person gets on Take over, shown to be watched: their
 * pointer and keys do not reach it.
 *
 * Under the page floats the conversation's own field. What is sent from it
 * and the agent's answer float over the page's foot, one exchange at a time
 * (`StageExchange.tsx`): the layout never changes for a send. Beside the page, on
 * the left, the conversation itself can be shown, only when the person asks
 * for it with the switch in the head; it never opens by itself. Where the two
 * do not fit side by side the switch puts one or the other in front.
 */
import './stage.css';
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Agent, AgentStatus } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import type { PersonRequest } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button } from '../../../ui/Button';
import { ChevronControl } from '../../../ui/ChevronControl';
import { confirm } from '../../../ui/ConfirmDialog';
import { copyText } from '../../../ui/CopyButton';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuItem } from '../../../ui/Menu';
import { isModalOpen } from '../../../ui/modal-state';
import { MiddleTruncate } from '../../../ui/Row';
import { Spinner } from '../../../ui/Spinner';
import { Splitter } from '../../../ui/Splitter';
import { BrowserView } from '../../browser/BrowserView';
import { views } from '../../browser/views';
import { Composer, type ComposerMessage } from '../../composer';
import { isSidebarSheetOpen, shell, useHeaderNames } from '../../shell';
import { AgentFace } from '../AgentFace';
import { AgentConversationView, conversationDrafts } from '../AgentRoom';
import { fail, sendToAgent, setPaused, updateAgent } from '../actions';
import { useApps } from '../apps';
import { chiefStrings } from '../chief/strings';
import { agentPaint } from '../colors';
import { useControls } from '../controls';
import { useConversation } from '../conversation';
import { headerState } from '../header-state';
import { useCoverUnderOverlays } from '../panel/overlays';
import { computerPage, nameOf, nameTail, titleOf } from '../panel/pages';
import { watchOfTab } from '../panel/watch-tab';
import { listedSiteOf, pendingSignIn, siteName } from '../sites';
import { shownConversation, useAgents } from '../store';
import { agentsStrings } from '../strings';
import { profileOf, useActingPage, useAgentTabs } from '../tabs';
import { openAt } from '../team';
import { useWatches } from '../watches';
import { CHAT, chatMax, chatView, chatWidth, sidebarYields, storedChatWidth } from './chat-column';
import { type ExchangeEntry, StageExchange } from './StageExchange';
import {
  closeStage,
  followedPage,
  openStage,
  pickedByHand,
  shownPage,
  stageWords,
  TAB_ROW,
  tabsInRow,
  useStageOpen,
} from './stage';
import { computerStrings } from './strings';

// ---------------------------------------------------------------- title row

/**
 * Who it is: its face, which moves with its state, and its name. The state in words is the
 * pill's, beside what answers it: the head does not say it again.
 */
function StageHead({
  agent,
  status,
  chat,
  onChat,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  /** The conversation is on screen; `null` while there is no page to show beside it. */
  readonly chat: boolean | null;
  readonly onChat: () => void;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(computerStrings);
  // The name is written here: the title bar's path does not write it again.
  useHeaderNames('agents');
  return (
    <header className="ag-cs-head ui-glass" data-weight="bar">
      {chat !== null && (
        <IconButton
          label={chat ? c.hideChat : c.showChat}
          icon="messages-square"
          pressed={chat}
          className="ag-cs-chat-toggle"
          data-action="toggle-chat"
          onClick={onChat}
        />
      )}
      <div className="ag-cs-who">
        <AgentFace agent={agent} status={status} size={24} hint="state" />
        <span className="ag-cs-name">{agent.name}</span>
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
  agentPage,
  shown,
  canOpen,
}: {
  readonly agent: Agent;
  readonly tabs: readonly BrowserTab[];
  /** The page the agent acts on in its turn. */
  readonly acting: string | null;
  /** The page the agent uses now: picking it follows the agent again; any other stays put. */
  readonly agentPage: string | null;
  readonly shown: BrowserTab;
  /** The person holds the page: they may open another. */
  readonly canOpen: boolean;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(computerStrings);
  const row = useRef<HTMLDivElement>(null);
  // A watch's own page is named after its watch, and leads with the watch's eye.
  const watches = useWatches(agent.id).list;
  // The room the row has for tabs, and the width the page shown takes in it: what does not fit
  // goes in a menu at the row's end, whole, rather than a tab cut there.
  const [fit, setFit] = useState<{ room: number; shown: number; more: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page shown is watched again when it changes
  useLayoutEffect(() => {
    const box = row.current;
    if (box === null) return;
    const read = (): void => {
      const style = getComputedStyle(box);
      const inner =
        box.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      const plus = box.querySelector<HTMLElement>(':scope > [data-action="new-page"]');
      const room = inner - (plus === null ? 0 : plus.offsetWidth + TAB_ROW.gap);
      const selected = box.querySelector<HTMLElement>('.ag-cs-tab-wrap[data-selected]');
      // The menu of the rest as it is drawn ("3 more", "12 más"), once it is there.
      const menu = box.querySelector<HTMLElement>(':scope > .ag-cs-more');
      const next = {
        room,
        shown: selected?.offsetWidth ?? TAB_ROW.least,
        more: menu === null ? TAB_ROW.more : menu.offsetWidth + TAB_ROW.gap,
      };
      setFit((before) =>
        before !== null &&
        before.room === next.room &&
        before.shown === next.shown &&
        before.more === next.more
          ? before
          : next,
      );
    };
    const watch = new ResizeObserver(read);
    watch.observe(box);
    const selected = box.querySelector('.ag-cs-tab-wrap[data-selected]');
    if (selected !== null) watch.observe(selected);
    read();
    return () => watch.disconnect();
  }, [shown.id, canOpen, tabs.length]);
  const ids = tabs.map((tab) => tab.id);
  const inRow = new Set(
    fit === null ? ids : tabsInRow(ids, shown.id, fit.shown, fit.room, fit.more),
  );
  const hidden = tabs.filter((tab) => !inRow.has(tab.id));
  const pick = (tab: BrowserTab): void =>
    openStage(agent.id, tab.id, pickedByHand(tab.id, agentPage));
  const open = (): void => {
    host
      .call('browser.open', { profile: profileOf(agent.id), url: null })
      .then((tab) => host.call('browser.takeOver', { tabId: tab.id }))
      .then((tab) => openStage(agent.id, tab.id, true))
      .catch(fail);
  };
  return (
    <div ref={row} className="ag-cs-tabrow">
      <div className="ag-cs-tabs" role="tablist" aria-label={s.pagesOf(agent.name)}>
        {tabs.map((tab) => {
          if (!inRow.has(tab.id)) return null;
          // The name its card gives it: a page has one name wherever it is shown. Without a
          // title of its own it is called by its site (and its path's last part beside another
          // page on that site), in the quieter ink, cut in the middle so what differs stays.
          const watch = watchOfTab(tab, watches);
          const named = watch === null ? titleOf(tab) : watch.name;
          const name = watch === null ? nameOf(tab, tabs) : watch.name;
          const title = name ?? s.emptyPage;
          const driven = tab.id === acting && !tab.held;
          const mark = tab.request !== null ? 'warn' : driven ? 'busy' : null;
          // Closing a page the agent is acting on stops what it does there: that is asked first.
          const close = async (): Promise<void> => {
            if (driven) {
              const yes = await confirm({
                title: s.closeActingTitle(agent.name),
                body: s.closeActingBody,
                confirmLabel: s.closePage,
              });
              if (!yes) return;
            }
            await host.call('browser.close', { tabId: tab.id }).catch(fail);
          };
          return (
            <div
              key={tab.id}
              role="presentation"
              className="ag-cs-tab-wrap"
              data-selected={tab.id === shown.id ? '' : undefined}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === shown.id}
                className="ag-cs-tab"
                data-tab={tab.id}
                data-driven={driven ? '' : undefined}
                data-watch={watch === null ? undefined : watch.id}
                title={named === null ? undefined : title}
                onClick={() => pick(tab)}
              >
                <span className="ag-cs-tab-icon">
                  {tab.openedBy === 'watch' ? (
                    <span role="img" aria-label={s.watchedPage}>
                      <Icon name="eye" size={14} />
                    </span>
                  ) : tab.loading ? (
                    <Spinner size={14} label={s.pageLoading} />
                  ) : tab.favicon !== null ? (
                    <img src={tab.favicon} alt="" width={14} height={14} draggable={false} />
                  ) : (
                    <Icon name="globe" size={14} />
                  )}
                </span>
                <span className="ag-cs-tab-title" data-quiet={named === null ? '' : undefined}>
                  {named === null && name !== null ? (
                    <MiddleTruncate text={title} keep={nameTail(title)} />
                  ) : (
                    title
                  )}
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
              {/* A watch's own page is the watch's: it goes when the watch ends. */}
              {tab.openedBy !== 'watch' && (
                <IconButton
                  label={s.closePage}
                  icon="x"
                  size={24}
                  className="ag-cs-tab-close"
                  data-action="close-page"
                  onClick={() => void close()}
                />
              )}
            </div>
          );
        })}
      </div>
      {hidden.length > 0 && (
        <Menu
          side="bottom"
          align="end"
          trigger={
            <ChevronControl
              size={28}
              label={c.moreTabs(hidden.length)}
              className="ag-cs-more"
              data-action="more-pages"
            />
          }
        >
          {hidden.map((tab) => (
            <MenuItem
              key={tab.id}
              {...(tab.favicon === null
                ? { icon: 'globe' as const }
                : {
                    leading: (
                      <img src={tab.favicon} alt="" width={14} height={14} draggable={false} />
                    ),
                  })}
              onSelect={() => pick(tab)}
            >
              {watchOfTab(tab, watches)?.name ?? nameOf(tab, tabs) ?? s.emptyPage}
            </MenuItem>
          ))}
        </Menu>
      )}
      {/* Past the row's end, after the pages. */}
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
  chat,
  onShowChat,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  readonly page: BrowserTab;
  readonly acting: string | null;
  /** The conversation is on screen beside the page: what it waits for is answered there. */
  readonly chat: boolean;
  /** Brings the conversation on screen, where the person reviews or answers. */
  readonly onShowChat: () => void;
}) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const apps = useApps();
  const state = useAgents();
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
  // It waits on the person in the conversation (an approval, a question): the pill says what, in
  // the ask's own words, with the one button that answers it; with the conversation beside the
  // page, where the ask's card says its words, only that it waits. Never Take over beside it:
  // that is not what is asked.
  const waits =
    !page.held && !asked && status?.state === 'waiting'
      ? status.waitingFor === 'review'
        ? 'review'
        : status.waitingFor === 'answer'
          ? 'answer'
          : null
      : null;
  const question =
    waits === 'answer' && status?.questionId != null
      ? (state.questions[status.questionId] ?? null)
      : null;
  // A turn that failed, or a plan's limit: the pill is where the large view says it.
  const stopped =
    !page.held && !asked && (status?.state === 'failed' || status?.state === 'limited')
      ? (headerState(status, s, language)?.words ?? null)
      : null;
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
          : waits === 'review'
            ? s.asksReview
            : waits === 'answer'
              ? (chat ? '' : (question?.text.trim() ?? '')) || s.asksAnswer
              : (stopped ?? stageWords(page, acting, status, s));
  // The ask of a tool (a question of its own, something to allow) is read from the conversation,
  // only while it waits, and only while the conversation that shows it is not on screen.
  const askThread =
    waits !== null && question === null && !chat && status?.threadId != null
      ? status.threadId
      : null;
  // With the conversation open, Answer goes to the ask itself, in the column: to its first
  // answer, past the card's head (where Permission opens the level, which answers nothing).
  const answer = (): void => {
    if (!chat) {
      onShowChat();
      return;
    }
    const card = document.querySelector<HTMLElement>('.ag-cs-chat .th-request');
    card?.scrollIntoView({ block: 'nearest' });
    (
      card?.querySelector<HTMLElement>(
        ':is(input, textarea, button):not(.th-request-head *, :disabled)',
      ) ?? card
    )?.focus();
  };
  const finish = (signedIn: boolean): void =>
    call(host.call('agents.finishSiteSignIn', { tabId: page.id, signedIn }));
  return (
    <div
      className="ag-cs-pill ui-glass"
      role="status"
      data-held={page.held ? '' : undefined}
      data-asks={asked ? '' : undefined}
      data-waits={waits ?? undefined}
      data-sign-in={signingIn ? '' : undefined}
    >
      <AgentFace agent={agent} status={status} size={20} hint={false} />
      {askThread !== null ? (
        <AskWords threadId={askThread} fallback={words} />
      ) : (
        <span className="ag-cs-pill-words" title={words}>
          {words}
        </span>
      )}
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
      ) : waits !== null ? (
        <Button size={28} variant="primary" data-action="show-ask" onClick={answer}>
          {waits === 'review' ? s.verbReview : s.verbAnswer}
        </Button>
      ) : page.openedBy === 'watch' ? null : (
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

/**
 * What a tool waits on, as its card in the conversation heads it: its one question, else its
 * title. Mounted only while it waits, so the conversation is read only then.
 */
function AskWords({
  threadId,
  fallback,
}: {
  readonly threadId: string;
  readonly fallback: string;
}) {
  const { items } = useConversation(threadId);
  let request: PersonRequest | null = null;
  for (let at = items.length - 1; at >= 0 && request === null; at--) {
    const item = items[at];
    if (item?.kind === 'request' && item.request.state === 'pending') request = item.request;
  }
  const [only] = request?.questions ?? [];
  const text =
    request === null
      ? ''
      : request.type === 'question' && request.questions.length === 1 && only !== undefined
        ? only.prompt.trim() || request.title.trim()
        : request.title.trim();
  const words = text || fallback;
  return (
    <span className="ag-cs-pill-words" title={words}>
      {words}
    </span>
  );
}

/** The field of the conversation, the floating one under the page and the column's alike. */
function draftKeyOf(agent: Agent, shown: ReturnType<typeof shownConversation>): string {
  return `${agent.id}:stage:${shown === null || shown.main ? 'main' : shown.thread.id}`;
}

/**
 * The conversation's own field, floating under the page while the conversation is hidden:
 * what is sent goes to the same conversation, and floats over the page with its answer.
 */
function StageComposer({
  agent,
  holding,
  onSent,
}: {
  readonly agent: Agent;
  /** The person holds one of its pages: its turn waits on them, so there is nothing to stop. */
  readonly holding: boolean;
  readonly onSent: (text: string) => void;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const state = useAgents();
  const shown = shownConversation(state, agent);
  const thread = shown?.thread ?? null;
  const threadId = thread?.id ?? null;
  const key = draftKeyOf(agent, shown);
  const provider = state.providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.state === 'ready' ? provider.id : null, agent.controls);
  const send = useCallback(
    (message: ComposerMessage) => {
      onSent(message.text);
      return sendToAgent(agent.id, threadId, message.text, message.whenBusy);
    },
    [agent.id, threadId, onSent],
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
      threadId={key}
      providers={state.providers}
      providerId={thread?.providerId ?? agent.providerId}
      controls={reading.controls ?? []}
      onControlChange={(id, value) => void updateAgent(agent.id, { controls: { [id]: value } })}
      state={thread?.state ?? 'idle'}
      started={threadId !== null}
      // What was typed here is still there in the column, and back here when it is hidden again.
      initialDraft={conversationDrafts.get(key)}
      onDraftChange={(draft, id) => {
        if (draft === null) conversationDrafts.delete(id);
        else conversationDrafts.set(id, draft);
      }}
      onSend={send}
      {...(holding ? {} : { onStop: stop })}
      placeholder={agent.primary ? c.handTo(agent.name) : s.messageTo(agent.name)}
    />
  );
}

/**
 * The conversation beside the page: the room's own, drawn in a column. Kept apart from the
 * stage's drawing: the stage draws again on every change of a page (each action of the agent),
 * and the conversation has nothing new to draw then.
 */
const StageChat = memo(function StageChat({
  agent,
  status,
  beside,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  /** The page shown beside it; `null` while the conversation is in front of the page instead. */
  readonly beside: string | null;
}) {
  const state = useAgents();
  const shown = shownConversation(state, agent);
  const key = draftKeyOf(agent, shown);
  return (
    <AgentConversationView
      key={key}
      draftKey={key}
      agent={agent}
      status={status}
      thread={shown?.thread ?? null}
      beside={beside}
    />
  );
});

// ------------------------------------------------------------------- stage

/** The person's text is in a field that still holds some: Escape is the field's, not the room's. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return target.value !== '';
  }
  return target.isContentEditable && (target.textContent ?? '').trim() !== '';
}

export function AgentStage({ agent, tabId }: { readonly agent: Agent; readonly tabId: string }) {
  const c = useStrings(computerStrings);
  const agentsState = useAgents();
  const status = agentsState.statuses[agent.id];
  const thread = shownConversation(agentsState, agent)?.thread ?? null;
  const { tabs, phase, lastUsed } = useAgentTabs(agent.id);
  const acting = useActingPage(agent.id, tabs);
  const page = shownPage(tabs, tabId);
  const pageId = page?.id ?? null;
  const holding = tabs.some((tab) => tab.held);
  // The page the agent uses now, the one its card shows: the large view goes with it.
  const agentPage = computerPage(tabs, acting, lastUsed)?.id ?? null;
  const byHand = useStageOpen(agent.id)?.byHand === true;
  const held = page?.held === true;

  // The conversation beside the page: remembered across agents and restarts, as is its width.
  const chatOpen = useSetting('workspace.computerChat');
  const storedWidth = useSetting('workspace.computerChatWidth');
  // Where the two do not fit side by side: the conversation switched to the front. Not kept.
  const [switched, setSwitched] = useState(false);
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [space, setSpace] = useState<number | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  // A drag of the divider runs: the page keeps its size until it ends.
  const [frozen, setFrozen] = useState(false);
  // Measured before the first paint: the page is placed once, where it belongs.
  useLayoutEffect(() => {
    if (body === null) return;
    setSpace(body.clientWidth);
    const observer = new ResizeObserver(() => setSpace(body.clientWidth));
    observer.observe(body);
    return () => observer.disconnect();
  }, [body]);
  const view = space === null ? null : chatView(space, chatOpen, switched);
  const width = space === null ? CHAT.initial : (dragged ?? chatWidth(storedWidth, space));
  const showChat = useCallback((): void => {
    if (view?.fit === 'switch') setSwitched(true);
    else void setSetting('workspace.computerChat', true);
  }, [view?.fit]);
  const toggleChat = (): void => {
    if (view?.fit === 'switch') setSwitched((before) => !before);
    else void setSetting('workspace.computerChat', !chatOpen);
  };
  // Sent from the floating field: the layout stays as it is. What was sent and the answer float
  // over the page's foot; a second send takes the place of the first, which fades out.
  const [exchange, setExchange] = useState<ExchangeEntry | null>(null);
  const [leaving, setLeaving] = useState<ExchangeEntry | null>(null);
  const [foot, setFoot] = useState(0);
  // The whole answer: the conversation on screen, as the head's switch shows it, at that answer.
  const threadId = thread?.id ?? null;
  const readAnswer = useCallback(
    (sentId: string | null): void => {
      showChat();
      if (sentId !== null && threadId !== null) openAt(agent.id, threadId, sentId);
    },
    [showChat, agent.id, threadId],
  );
  const latest = useRef<ExchangeEntry | null>(null);
  latest.current = exchange;
  const sends = useRef(0);
  const onSent = useCallback((text: string): void => {
    sends.current += 1;
    setLeaving(latest.current);
    setExchange({ key: sends.current, text, at: Date.now() });
  }, []);
  // The conversation on screen says it all: the exchange goes.
  const chatShown = view?.chat === true;
  useEffect(() => {
    if (!chatShown) return;
    setExchange(null);
    setLeaving(null);
  }, [chatShown]);

  // A window too narrow for the page beside the sidebar: the sidebar gives way while the page is
  // large in front, and comes back with it. Only on crossing: the person may bring it back.
  const sidebarWidth = useSetting('workspace.sidebarWidth');
  const agentsShown = useSetting('workspace.section') === 'agents';
  useEffect(() => {
    if (!agentsShown) return;
    let last: boolean | null = null;
    const apply = (): void => {
      const yields = sidebarYields(window.innerWidth, sidebarWidth);
      if (yields === last) return;
      last = yields;
      shell.yieldSidebar(yields);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      shell.yieldSidebar(false);
    };
  }, [agentsShown, sidebarWidth]);
  // Taken over (from the conversation in front, too), the page comes to the front: it is theirs.
  useEffect(() => {
    if (held) setSwitched(false);
  }, [held]);
  // It goes where the agent goes, a page it just opened included, as its card does; a page the
  // person picked by hand, or holds, stays in front. The page it showed closed: it follows the
  // agent again; with no page left, the conversation comes back.
  useEffect(() => {
    if (phase !== 'ready') return;
    if (pageId === null) {
      closeStage();
      return;
    }
    if (pageId !== tabId) {
      openStage(agent.id, agentPage ?? pageId);
      return;
    }
    const next = followedPage({ tabId, byHand: byHand || held }, agentPage);
    if (next !== tabId) openStage(agent.id, next);
  }, [phase, pageId, tabId, agent.id, agentPage, byHand, held]);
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
  // Escape closes what is on top first: a menu or a dialog (theirs), the sidebar's sheet (the
  // shell's), the conversation switched to the front, and then the large view itself.
  const narrowChat = view?.fit === 'switch' && view.chat;
  useEffect(() => {
    // Read before anyone acts on the key: the sheet closes on this same Escape.
    let sheet = false;
    let modal = false;
    const before = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      sheet = isSidebarSheetOpen();
      modal = isModalOpen();
    };
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
      if (sheet || modal || isModalOpen() || typing(event.target)) return;
      event.preventDefault();
      if (narrowChat) setSwitched(false);
      else closeStage();
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [narrowChat]);

  const beside = view?.fit === 'beside' && view.chat;
  // The height at the page's foot that is not drawn: the exchange floats there.
  const floatingFoot = view?.floating === true && exchange !== null ? foot : 0;
  return (
    <div className="ag-cs" data-agent={agent.id} data-tab={pageId ?? undefined}>
      <StageHead
        agent={agent}
        status={status}
        chat={page === null || view === null ? null : view.chat}
        onChat={toggleChat}
      />
      {page !== null && (
        <div
          ref={setBody}
          className="ag-cs-body"
          data-chat={view?.chat ? (beside ? 'beside' : 'front') : undefined}
        >
          {view?.chat === true && (
            <section
              className="ag-cs-chat"
              aria-label={c.conversation}
              style={{ ...agentPaint(agent.color), ...(beside ? { width } : {}) }}
            >
              <StageChat agent={agent} status={status} beside={beside ? page.id : null} />
            </section>
          )}
          {beside && space !== null && (
            // Dragged, the page holds its size behind its still image until the drag ends.
            <div
              className="ag-cs-grip"
              onPointerDownCapture={(event: PointerEvent<HTMLDivElement>) => {
                if (event.button === 0) setFrozen(true);
              }}
            >
              <Splitter
                line
                label={c.resizeChat}
                pane="before"
                value={width}
                onValueChange={setDragged}
                onCommit={(next) => {
                  setDragged(null);
                  setFrozen(false);
                  void setSetting('workspace.computerChatWidth', storedChatWidth(next));
                }}
                min={CHAT.min}
                max={chatMax(space)}
                defaultValue={CHAT.initial}
                snap={[CHAT.initial]}
              />
            </div>
          )}
          {view?.page === true && (
            <div className="ag-cs-side">
              <StageTabs
                agent={agent}
                tabs={tabs}
                acting={acting}
                agentPage={agentPage}
                shown={page}
                canOpen={page.held}
              />
              <StageNav page={page} />
              <div
                className="ag-cs-page"
                style={{ '--ag-cs-foot': `${floatingFoot}px` } as CSSProperties}
              >
                <BrowserView
                  key={page.id}
                  tabId={page.id}
                  readOnly={!page.held}
                  frozen={frozen}
                  agentSize
                  foot={floatingFoot}
                  addressShown
                  className="ag-cs-real"
                />
                {view.floating && exchange !== null && (
                  <StageExchange
                    agent={agent}
                    threadId={thread?.id ?? null}
                    queued={thread?.queued ?? []}
                    entry={exchange}
                    leaving={leaving}
                    holding={holding}
                    onLeft={() => setLeaving(null)}
                    onReadAll={readAnswer}
                    onFoot={setFoot}
                  />
                )}
              </div>
              <div className="ag-cs-dock">
                <StagePill
                  agent={agent}
                  status={status}
                  page={page}
                  acting={acting}
                  chat={view.chat}
                  onShowChat={showChat}
                />
                {view.floating && <StageComposer agent={agent} holding={holding} onSent={onSent} />}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
