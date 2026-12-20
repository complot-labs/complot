/**
 * The agent's browser, shown without a browser's frame: one card, its
 * computer, however many pages it has open. The card is the page that
 * matters now (the one it asks about, acts on, or touched last), as a live
 * miniature, with the page's icon and title under it and how many more pages
 * are open. One press opens the computer large on that page, where every page
 * is a tab (`../stage`); nothing on the card closes anything.
 */
import type { Agent } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { MiddleTruncate } from '../../../ui/Row';
import { ScrollArea } from '../../../ui/ScrollArea';
import { Spinner } from '../../../ui/Spinner';
import { failureOf, failureWords } from '../../browser/failure';
import { PageThumb } from '../../browser/PageThumb';
import { browserViewStrings } from '../../browser/strings';
import { useSectionVisible } from '../../shell';
import { fail, updateAgent } from '../actions';
import { pointerShown } from '../stage/layer-model';
import { openStage } from '../stage/stage';
import { computerStrings } from '../stage/strings';
import { useAgents } from '../store';
import { agentsStrings } from '../strings';
import { profileOf, useActingPage, useAgentTabs } from '../tabs';
import { type ComputerCard, computerCard, nameTail, type PageCard } from './pages';

// ---------------------------------------------------------------------- card

/**
 * What stands in the picture when there is no page to show: why, in words,
 * and the one thing to do about it where there is one. The site is the
 * card's name right under it.
 */
function CardMark({ card }: { readonly card: PageCard }) {
  const v = useStrings(browserViewStrings);
  if (card.state === 'failed' && card.error !== null) {
    const failure = failureOf(card.error);
    // Again to the address it tried: a page that failed before it got there is still blank.
    const retry = (): void => {
      const again =
        card.address !== ''
          ? host.call('browser.navigate', { tabId: card.id, url: card.address })
          : host.call('browser.go', { tabId: card.id, action: 'reload' });
      void again.catch(fail);
    };
    return (
      <span className="ag-card-mark" data-tone="bad">
        <Icon name="circle-alert" size={16} />
        <span>{failureWords(failure.kind, v)}</span>
        {failure.retry && (
          <Button
            size={28}
            variant="outline"
            className="ag-card-retry"
            data-action="try-again"
            onClick={retry}
          >
            {v.tryAgain}
          </Button>
        )}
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

/**
 * The agent's computer, one card. The picture is the page it shows now, cut
 * to the card and drawn pixel for pixel; when the agent moves to another page
 * the picture is that page's at once (a new picture, never a slide). The whole
 * card is one target.
 */
function Computer({
  computer,
  seen,
  pointer,
  onOpen,
}: {
  readonly computer: ComputerCard;
  /** The tab is on screen: its picture is kept current. */
  readonly seen: boolean;
  /** The agent's pointer over the picture, as over the page shown large. */
  readonly pointer: { readonly name: string; readonly color: string; readonly works: boolean };
  readonly onOpen: (tabId: string) => void;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(computerStrings);
  const { page, more } = computer;
  const broken = page.state === 'failed' || page.state === 'crashed';
  // The page's name, the same its tab gives it when it is open large: its title, else its site
  // (and its path's last part beside another page on that site), cut in the middle.
  const title = page.name ?? s.emptyPage;
  const named = page.title !== null || page.name === null;
  // One quiet mark, in a state color only where the state means something to the person: the
  // request itself is said above the field in the conversation; here the card only marks it.
  const mark = page.state === 'asks' ? 'warn' : page.driven ? 'busy' : null;
  // The whole card is one target: a button laid over it, under the one action a failed page
  // offers in its picture (a button cannot hold another).
  return (
    <div
      className="ag-card"
      data-state={page.state}
      data-driven={page.driven ? '' : undefined}
      data-tab={page.id}
    >
      <button
        type="button"
        className="ag-card-hit"
        aria-label={title}
        onClick={() => onOpen(page.id)}
      />
      <span className="ag-card-shot">
        {!broken && (
          <PageThumb
            key={page.id}
            tabId={page.id}
            active={seen}
            className="ag-card-thumb"
            pointer={page.state === 'held' ? null : pointer}
          />
        )}
        <CardMark card={page} />
        {page.state === 'asleep' && (
          <span className="ag-card-rest" role="img" aria-label={s.asleep}>
            <Icon name="moon" size={14} />
          </span>
        )}
        {/* What a press does, said over the picture while the pointer is on the card. */}
        <span className="ag-card-pill" aria-hidden="true">
          {s.openPage}
        </span>
      </span>
      <span className="ag-card-line">
        <span className="ag-card-icon">
          {computer.loading ? (
            <Spinner size={14} label={s.pageLoading} />
          ) : computer.favicon !== null ? (
            <img src={computer.favicon} alt="" width={14} height={14} draggable={false} />
          ) : (
            <Icon name="globe" size={14} />
          )}
        </span>
        <span className="ag-card-title" data-quiet={page.title === null ? '' : undefined}>
          {named ? title : <MiddleTruncate text={title} keep={nameTail(title)} />}
        </span>
        {page.state === 'held' && (
          <span className="ag-card-held" role="img" aria-label={s.youAreInControl}>
            <Icon name="hand" size={14} />
          </span>
        )}
        {page.watched && (
          <span className="ag-card-held" role="img" aria-label={s.watchedPage}>
            <Icon name="eye" size={14} />
          </span>
        )}
        {mark !== null && (
          <span
            className="ag-card-dot"
            data-tone={mark}
            role="img"
            aria-label={mark === 'warn' ? s.asksTakeOver : s.pageInUse}
          />
        )}
        {more > 0 && <span className="ag-card-more">{c.morePages(more)}</span>}
        {/* Pages a watch keeps are its own, said apart from the agent's, with the watch's eye. */}
        {computer.watching > 0 && (
          <span
            className="ag-card-more ag-card-watching"
            title={c.watchedPagesLabel(computer.watching)}
          >
            <Icon name="eye" size={14} />
            {c.watchedPages(computer.watching)}
          </span>
        )}
      </span>
      {/* Where the panel is a sheet over the conversation, the ask is not seen there: the card
          says it. Beside the conversation it is said once, above the field. */}
      {page.state === 'asks' && page.reason !== null && (
        <span className="ag-card-reason">{page.reason}</span>
      )}
    </div>
  );
}

// ------------------------------------------------------------- panel head

/** In the panel's head while the Browser tab is in front: a new page for the person to use. */
export function BrowserTools({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  if (!agent.tools.browser) return null;
  // A page the person opens is theirs until they hand it back: it opens large, in their hands.
  const open = (): void => {
    host
      .call('browser.open', { profile: profileOf(agent.id), url: null })
      .then((tab) => host.call('browser.takeOver', { tabId: tab.id }))
      .then((tab) => openStage(agent.id, tab.id, true))
      .catch(fail);
  };
  return <IconButton label={s.newPage} icon="plus" data-action="new-page" onClick={open} />;
}

// ---------------------------------------------------------------------- tab

export function BrowserTab({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { statuses } = useAgents();
  const status = statuses[agent.id];
  const { tabs, phase, error, lastUsed } = useAgentTabs(agent.id);
  const acting = useActingPage(agent.id, tabs);
  const seen = useSectionVisible('agents');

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
  const computer = computerCard(tabs, acting, lastUsed);
  if (computer === null) {
    // A paused agent takes no messages: there is nothing to ask it.
    return (
      <EmptyState icon="globe" line={agent.paused ? s.nothingOpen : s.askToOpen(agent.name)} />
    );
  }
  // The card opens its page large, in place of the conversation.
  return (
    <div className="ag-browser">
      <ScrollArea className="ag-cards-scroll" label={s.pageTabs}>
        <div className="ag-computer">
          <Computer
            computer={computer}
            seen={seen}
            pointer={{
              name: agent.name,
              color: agent.color,
              // The card is the page it uses now: its pointer is there while it works.
              works: pointerShown(status, computer.page.id, computer.page.id),
            }}
            onOpen={(tabId) => openStage(agent.id, tabId)}
          />
        </div>
      </ScrollArea>
    </div>
  );
}
