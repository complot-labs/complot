/**
 * What waits for the person, whichever agent it belongs to, the one that waited longest first:
 * who asks, what, since when, and the one act that answers it. Taking a page is done from here;
 * a question or an approval is answered on its own card, which is where the act leads: nothing
 * is allowed from this list.
 */
import { memo } from 'react';
import type { Agent, AgentStatus, AttentionItem, AttentionKind } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { RelativeTime } from '../../../ui/RelativeTime';
import { ScrollArea } from '../../../ui/ScrollArea';
import { isPanelOpen, shell, useHeaderNames } from '../../shell';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { tryAgainFrom } from '../again';
import { openWaiting } from '../goals/open-work';
import { openStage } from '../stage/stage';
import { agentOf, focusDetails, selectAgent, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { useTeam } from '../team';
import { plainLine } from '../text';
import './needs.css';

const ACTS = {
  question: 'verbAnswer',
  approval: 'verbReview',
  takeOver: 'verbTakeOver',
  proposal: 'verbReview',
  routinePaused: 'needsOpen',
  signedOut: 'needsOpen',
  decide: 'verbAnswer',
  ready: 'verbReview',
  failed: 'needsAgain',
} as const satisfies Record<AttentionKind, keyof AgentsStrings>;

function act(item: AttentionItem): void {
  if (item.kind === 'takeOver') {
    host
      .call('browser.takeOver', { tabId: item.subjectId })
      .then(() => {
        selectAgent(item.agentId);
        openStage(item.agentId, item.subjectId);
      })
      .catch(fail);
    return;
  }
  if (item.kind === 'routinePaused') {
    selectAgent(item.agentId);
    focusDetails('routines', item.subjectId);
    if (!isPanelOpen()) shell.togglePanel();
    return;
  }
  if (item.kind === 'failed' && item.threadId !== null) {
    const { agentId, threadId } = item;
    // Where there is nothing to repeat, its room says what happened.
    void tryAgainFrom(agentId, threadId)
      .then((tried) => {
        if (!tried) see(item);
      })
      .catch(fail);
    return;
  }
  see(item);
}

/** The place where it is: the conversation at that card, or at the turn that failed. */
function see(item: AttentionItem): void {
  openWaiting(item);
}

/** What a plan left for the person was done elsewhere, or needs nothing any more. */
function settle(item: AttentionItem): Promise<void> {
  const [goalId = ''] = item.subjectId.split(':');
  return host.call('goals.settle', { goalId, need: item.text }).then(() => undefined, fail);
}

/** Its own words: that a page is asked for is what its act says. */
function wordsOf(item: AttentionItem): string {
  const said = plainLine(item.text);
  if (item.kind !== 'takeOver') return said;
  const at = said.indexOf(': ');
  return at < 0 ? said : said.slice(at + 2);
}

/** One thing that waits. An agent at work says something many times a second: only its rows draw. */
const NeedRow = memo(function NeedRow({
  item,
  agent,
  status,
}: {
  readonly item: AttentionItem;
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
}) {
  const s = useStrings(agentsStrings);
  // A tool's own question is answered, as its row says: only a permission is reviewed.
  const question =
    item.kind === 'approval' &&
    status?.waitingFor === 'answer' &&
    status.threadId === item.threadId;
  return (
    <li className="nd-row" data-kind={item.kind}>
      <AgentFace agent={agent} status={status} size={32} hint={false} />
      {/* The words lead to where it is; the act answers it. */}
      <button type="button" className="nd-text" onClick={() => see(item)}>
        <span className="nd-line">
          <span className="nd-name">{agent.name}</span>
          <span className="nd-since">
            <RelativeTime date={item.since} />
          </span>
        </span>
        <span className="nd-ask">{wordsOf(item)}</span>
      </button>
      {item.kind === 'decide' && (
        <Button size={28} data-action="settle" onClick={() => settle(item)}>
          {s.needsDone}
        </Button>
      )}
      <Button size={28} variant="outline" data-action="act" onClick={() => act(item)}>
        {question ? s.verbAnswer : s[ACTS[item.kind]]}
      </Button>
    </li>
  );
});

export function NeedsScreen() {
  const s = useStrings(agentsStrings);
  const state = useAgents();
  const { items } = useTeam().attention;
  useHeaderNames('agents');
  return (
    <div className="nd-screen" data-screen="needs">
      <header className="ag-head ui-glass" data-weight="bar">
        <h1 className="ag-head-name">{s.needsYou(items.length)}</h1>
      </header>
      {items.length === 0 ? (
        <EmptyState icon="list-checks" line={s.needsNothing} />
      ) : (
        <ScrollArea className="nd-scroll" fade>
          <ul className="nd-list" aria-label={s.needsYou(items.length)}>
            {items.map((item) => {
              const agent = agentOf(state, item.agentId);
              if (agent === null) return null;
              return (
                <NeedRow
                  key={item.key}
                  item={item}
                  agent={agent}
                  status={state.statuses[agent.id]}
                />
              );
            })}
          </ul>
        </ScrollArea>
      )}
    </div>
  );
}
