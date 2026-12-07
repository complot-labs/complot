/**
 * The agent's browser, shown without a browser's frame: one card per page it
 * has open (a picture of the page, its title, where it is). A card opens the
 * page large, in place of the conversation (`../stage`).
 */
import type { Agent } from '../../../../shared/agents';
import type { BrowserTab as Page } from '../../../../shared/browser';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { EmptyState } from '../../../ui/EmptyState';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { ScrollArea } from '../../../ui/ScrollArea';
import { Tooltip } from '../../../ui/Tooltip';
import { failureOf, failureWords } from '../../browser/failure';
import { PageThumb } from '../../browser/PageThumb';
import { browserViewStrings } from '../../browser/strings';
import { useSectionVisible } from '../../shell';
import { fail, updateAgent } from '../actions';
import { openStage, shownPage } from '../stage/stage';
import { useAgents } from '../store';
import { agentsStrings } from '../strings';
import { profileOf, useActingPage, useAgentTabs } from '../tabs';
import { type PageCard, pageCards } from './pages';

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
        <span>{v.crashed}</span>
      </span>
    );
  }
  return null;
}

function PageCardView({
  agent,
  card,
  seen,
  onOpen,
}: {
  readonly agent: Agent;
  readonly card: PageCard;
  /** The tab is on screen: its pictures are kept current. */
  readonly seen: boolean;
  readonly onOpen: (tabId: string) => void;
}) {
  const s = useStrings(agentsStrings);
  const broken = card.state === 'failed' || card.state === 'crashed';
  // The page's name, the same its tab gives it when it is open large; what went wrong is said
  // in its picture, not again in its name.
  const title = card.title ?? s.untitled;
  // A request is said above the field in the conversation: here the card only marks it.
  const where =
    card.state === 'held' ? s.youAreInControl : card.host === '' ? s.emptyPage : card.host;
  // One quiet mark, in a state color only where the state means something to the person.
  const mark =
    card.state === 'asks' ? 'warn' : card.state === 'held' || card.driven ? 'busy' : null;
  // Closing a page the agent is acting on stops what it does there: that is asked first.
  const close = async (): Promise<void> => {
    if (card.driven) {
      const yes = await confirm({
        title: s.closeActingTitle(agent.name),
        body: s.closeActingBody,
        confirmLabel: s.closePage,
      });
      if (!yes) return;
    }
    await host.call('browser.close', { tabId: card.id }).catch(fail);
  };
  return (
    <div
      className="ag-card"
      data-state={card.state}
      data-driven={card.driven ? '' : undefined}
      data-tab={card.id}
    >
      <button type="button" className="ag-card-open" onClick={() => onOpen(card.id)}>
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
          {/* What a click does, said over the picture while the pointer is on the card. */}
          <span className="ag-card-pill" aria-hidden="true">
            {s.openPage}
          </span>
        </span>
        <span className="ag-card-title" data-quiet={card.title === null ? '' : undefined}>
          {title}
        </span>
        <span className="ag-card-where">
          {mark !== null && (
            <span
              className="ag-card-dot"
              data-tone={mark}
              role="img"
              aria-label={
                card.state === 'asks' ? s.asksTakeOver : card.driven ? s.pageInUse : where
              }
            />
          )}
          <span className="ag-card-host">{where}</span>
        </span>
      </button>
      <IconButton
        label={s.closePage}
        icon="x"
        size={24}
        className="ag-card-close"
        data-action="close-page"
        onClick={() => void close()}
      />
    </div>
  );
}

function PageCards({
  agent,
  tabs,
  acting,
  onOpen,
}: {
  readonly agent: Agent;
  readonly tabs: readonly Page[];
  /** The page the agent acts on in its turn. */
  readonly acting: string | null;
  readonly onOpen: (tabId: string) => void;
}) {
  const s = useStrings(agentsStrings);
  const seen = useSectionVisible('agents');
  const cards = pageCards(tabs, acting);
  return (
    <div className="ag-browser">
      <ScrollArea className="ag-cards-scroll" label={s.pageTabs}>
        <ul className="ag-cards" aria-label={s.pageTabs}>
          {cards.map((card) => (
            <li key={card.id}>
              <PageCardView agent={agent} card={card} seen={seen} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      </ScrollArea>
    </div>
  );
}

// ------------------------------------------------------------- panel head

/**
 * In the panel's head while the Browser tab is in front: a new page for the
 * person to use, and the agent's computer filling the window.
 */
export function BrowserTools({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { tabs } = useAgentTabs(agent.id);
  if (!agent.tools.browser) return null;
  // A page the person opens is theirs until they hand it back: it opens large, in their hands.
  const open = (): void => {
    host
      .call('browser.open', { profile: profileOf(agent.id), url: null })
      .then((tab) => host.call('browser.takeOver', { tabId: tab.id }))
      .then((tab) => openStage(agent.id, tab.id))
      .catch(fail);
  };
  const page = shownPage(tabs, '');
  return (
    <>
      <IconButton label={s.newPage} icon="plus" data-action="new-page" onClick={open} />
      {page !== null && (
        <IconButton
          label={s.expandBrowser}
          icon="maximize"
          data-action="expand"
          onClick={() => openStage(agent.id, page.id)}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------- tab

export function BrowserTab({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { statuses } = useAgents();
  const status = statuses[agent.id];
  const { tabs, phase, error } = useAgentTabs(agent.id);
  const acting = useActingPage(agent.id, tabs);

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
  if (tabs.length === 0) {
    // A paused agent takes no messages: there is nothing to ask it.
    return (
      <EmptyState icon="globe" line={agent.paused ? s.nothingOpen : s.askToOpen(agent.name)} />
    );
  }
  // A card opens its page large, in place of the conversation.
  return (
    <PageCards
      agent={agent}
      tabs={tabs}
      acting={acting}
      onOpen={(tabId) => openStage(agent.id, tabId)}
    />
  );
}
