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
import { openStage } from '../stage/stage';
import { agentOf, focusDetails, selectAgent, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { openAt, useTeam } from '../team';
import { plainLine } from '../text';
import './needs.css';

const ACTS = {
  question: 'verbAnswer',
  approval: 'verbReview',
  takeOver: 'verbTakeOver',
  proposal: 'verbReview',
  routinePaused: 'needsOpen',
  signedOut: 'needsOpen',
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
  openAt(item.agentId, item.threadId, item.itemId);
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
      <span className="nd-text">
        <span className="nd-line">
          <span className="nd-name">{agent.name}</span>
          <span className="nd-since">
            <RelativeTime date={item.since} />
          </span>
        </span>
        <p className="nd-ask">{plainLine(item.text)}</p>
      </span>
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
