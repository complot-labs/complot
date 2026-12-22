/**
 * What the chief of staff's work looks like inside a conversation: a task
 * handed to another agent is a centred event that opens the other side; an
 * offer is a card with two buttons; a briefing is marked where it starts and
 * ends with what needs the person, one click away; a check-in is a short
 * card of facts with a place to go each.
 */
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import type { Briefing, Delegation, Proposal } from '../../../../shared/agents';
import type { Item } from '../../../../shared/sessions';
import { withoutFinalPeriod } from '../../../../shared/wording';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { Icon } from '../../../ui/Icon';
import { formatReset } from '../../thread/format';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { AgentAside } from '../aside';
import { clock, scheduleWords, whenWords } from '../format';
import { openWaiting } from '../goals/open-work';
import type { RowPlace } from '../model';
import { BriefingRetry } from '../reading/Briefing';
import { TriggerLine } from '../reading/Lines';
import { useReported, useRoom } from '../room-context';
import { agentOf, focusDetails, selectAgent, useAgents } from '../store';
import { agentsStrings } from '../strings';
import { openAt, teamStore, useTeam } from '../team';
import { plainLine } from '../text';
import { JumpRow } from './JumpRow';
import { failureWords, refusalWords } from './refusal';
import { chiefStrings } from './strings';
import { TaskCard } from './TaskCard';
import { rootOf } from './team-model';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

/** The notices this file draws; any other is the conversation's own. */
export const TEAM_NOTICES: readonly string[] = [
  'delegation',
  'message',
  'proposal',
  'briefing',
  'checkIn',
  'agentMade',
  'goal',
  'codeWork',
  'draft',
  'nudge',
];

export function isTeamNotice(item: NoticeItem): boolean {
  return TEAM_NOTICES.includes(item.notice.subject?.kind ?? '');
}

const subjectOf = (item: NoticeItem): string => item.notice.subject?.id ?? '';

// -------------------------------------------------------------- delegations

/** A task short enough for the event's one line to say it whole. */
export function fitsTheEvent(task: string): boolean {
  const text = task.trim();
  return text.length <= 64 && !text.includes(String.fromCharCode(10));
}

/** A delegation by the id a message's origin names, once it is known. */
export function useDelegation(id: string | null): Delegation | null {
  return useSyncExternalStore(teamStore.subscribe, () =>
    id === null ? null : (teamStore.get().delegations[id] ?? null),
  );
}

/**
 * "Asked Research · find the three sources", then how it went. From the
 * conversation that assigned it, both lines open the other agent's
 * conversation where it took the task and where it answered; from the
 * conversation that took it, they open the one that asked.
 */
export function DelegationLine({
  item,
  fallback,
  place,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
  /** Where the row stands in the conversation: a task's card sits in the chief's column. */
  readonly place?: RowPlace;
}) {
  const s = useStrings(chiefStrings);
  const language = useLanguage();
  const { agent } = useRoom();
  const state = useAgents();
  const team = useTeam();
  const delegation = team.delegations[subjectOf(item)];
  // The reason is read once: in the message that brought the failure back, when there is one.
  const reported = useReported(subjectOf(item));
  if (delegation === undefined) return <div className="ab-row ab-inset">{fallback}</div>;

  const assigned = delegation.fromAgentId === agent.id;
  // Where the chief of staff handed it out: one card that follows the task and its follow-ups.
  if (assigned && agent.primary) {
    const card = <TaskCard root={rootOf(delegation, team.delegations)} />;
    // In the chief's column, on the same edge as the other cards it makes.
    return place === undefined ? card : <AgentAside place={place}>{card}</AgentAside>;
  }
  const other = agentOf(state, assigned ? delegation.toAgentId : delegation.fromAgentId);
  // In the agent's own conversation the task is said once: one marker in the room's form
  // ("Task from Vera · 7:46"), the task under it as the message; its answer is the turn below.
  if (!assigned) {
    const from = other?.name ?? s.someone;
    return (
      <TriggerLine
        glyph={
          other === null ? 'circle-user' : <AgentFace agent={other} size={16} still hint={false} />
        }
        name={delegation.parentId == null ? s.taskFrom(from) : s.followUpFrom(from)}
        at={item.at}
        open={{
          label: s.openConversationOf(from),
          run: () => openAt(delegation.fromAgentId, delegation.fromThreadId, delegation.fromItemId),
        }}
        openKey={`task:${delegation.id}`}
        marker="task"
        data={{
          'data-delegation': delegation.id,
          'data-side': 'to',
          'data-state': delegation.state,
        }}
      />
    );
  }
  // The specialist by its name as the task named it: one that does not exist has only that.
  const specialistName = agentOf(state, delegation.toAgentId)?.name ?? delegation.toName;
  const name = other?.name ?? (assigned ? specialistName : s.someone);
  const refusal =
    delegation.state === 'refused'
      ? // The reset is written as every limit writes it: "resets 3:00 pm", "resets Wed 10:00 am".
        refusalWords(delegation, specialistName || s.someone, s, (at) =>
          formatReset(at, Date.now(), language),
        )
      : null;
  const said = delegation.state === 'failed' && !reported ? failureWords(delegation, s) : null;
  // In the specialist's own conversation the tool's error is read in the foot of the turn
  // that failed, right under the event: the event says "Failed" alone.
  const failure = !assigned && said !== null && said === delegation.toolError ? null : said;
  const openStart = (): void =>
    assigned
      ? openAt(delegation.toAgentId, delegation.toThreadId, delegation.toItemId)
      : openAt(delegation.fromAgentId, delegation.fromThreadId, delegation.fromItemId);
  const openEnd = (): void =>
    assigned
      ? openAt(delegation.toAgentId, delegation.toThreadId, null, delegation.toTurnId)
      : openAt(delegation.fromAgentId, delegation.fromThreadId, delegation.fromItemId);

  const working = delegation.state === 'working';
  return (
    <div
      className="ab-row ab-marker ch-deleg"
      data-delegation={delegation.id}
      data-state={delegation.state}
      data-side={assigned ? 'from' : 'to'}
    >
      <button
        type="button"
        className="ab-marker-chip ch-deleg-chip"
        title={delegation.task}
        aria-label={s.openConversationOf(name)}
        onClick={openStart}
      >
        {other !== null && (
          <AgentFace
            agent={other}
            status={assigned && working ? state.statuses[other.id] : undefined}
            size={16}
            still={!(assigned && working)}
            hint={false}
          />
        )}
        <span className="ch-deleg-who">{assigned ? s.asked(name) : s.askedBy(name)}</span>
        <span className="ch-deleg-task">{plainLine(delegation.task)}</span>
      </button>
      {delegation.state === 'sent' && assigned && (
        <span className="ab-marker-note">{s.delegationSent}</span>
      )}
      {working && assigned && <span className="ab-marker-note">{s.delegationWorking}</span>}
      {(delegation.state === 'replied' || delegation.state === 'done') && (
        <button type="button" className="ch-deleg-end" data-action="open-reply" onClick={openEnd}>
          <Icon name="reply" size={12} />
          <span>{s.delegationReplied(specialistName || s.someone)}</span>
        </button>
      )}
      {delegation.state === 'failed' && (
        <span className="ch-deleg-problem" data-tone="bad">
          {s.delegationFailed}
          {failure !== null && ` ·\u00a0${withoutFinalPeriod(plainLine(failure))}`}
        </span>
      )}
      {delegation.state === 'refused' && (
        <span className="ch-deleg-problem">
          {s.delegationRefused}
          {refusal !== null && ` ·\u00a0${refusal}`}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- proposals

const PROPOSAL_WORDS = {
  routine: 'proposalRoutine',
  agent: 'proposalAgent',
  team: 'proposalTeam',
} as const;

const PROPOSAL_ICONS = { routine: 'alarm-clock', agent: 'plus', team: 'users' } as const;

const CLOSED_WORDS = { accepted: 'accepted', dismissed: 'dismissed', expired: 'expired' } as const;

/** What accepting made, each a way in. */
function Made({ proposal }: { readonly proposal: Proposal }) {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  if (proposal.kind === 'routine') {
    const id = proposal.created[0];
    if (id === undefined) return null;
    return (
      <div className="ch-card-actions">
        <Button
          size={28}
          iconEnd="arrow-up-right"
          data-action="open-created"
          onClick={() => {
            selectAgent(proposal.agentId);
            focusDetails('routines', id);
          }}
        >
          {s.openCreated}
        </Button>
      </div>
    );
  }
  const made = proposal.created.map((id) => agentOf(state, id)).filter((agent) => agent !== null);
  if (made.length === 0) return null;
  return (
    <div className="ch-card-actions ch-made">
      {made.map((agent) => (
        <button
          key={agent.id}
          type="button"
          className="ch-made-agent"
          data-action="open-created"
          data-agent={agent.id}
          onClick={() => selectAgent(agent.id)}
        >
          <AgentFace agent={agent} size={20} still hint={false} />
          <span>{agent.name}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Something the agent offers: a routine, a specialist, or a whole team with
 * each member ticked or not. The person accepts or dismisses; nothing exists
 * until they accept.
 */
export function ProposalCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(chiefStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const team = useTeam();
  const roster = useAgents();
  const proposal = team.proposals[subjectOf(item)];
  const [left, setLeft] = useState<readonly number[]>([]);
  const [busy, setBusy] = useState<'accept' | 'dismiss' | null>(null);
  if (proposal === undefined) return fallback;

  const open = proposal.state === 'open';
  const picks = proposal.agents.map((_, index) => index).filter((index) => !left.includes(index));
  // After accepting a part of a team, the members that were left out read as left out.
  const madeNames = roster.agents
    .filter((agent) => proposal.created.includes(agent.id))
    .map((agent) => agent.name);
  const partly =
    proposal.state === 'accepted' &&
    proposal.kind === 'team' &&
    madeNames.length > 0 &&
    proposal.created.length < proposal.agents.length;
  const answer = (accept: boolean): void => {
    if (busy !== null) return;
    setBusy(accept ? 'accept' : 'dismiss');
    const call = accept
      ? host.call('agents.acceptProposal', {
          id: proposal.id,
          picks: proposal.kind === 'team' ? picks : null,
        })
      : host.call('agents.dismissProposal', { id: proposal.id });
    call.catch(fail).finally(() => setBusy(null));
  };

  return (
    <div
      className="ch-card"
      data-proposal={proposal.id}
      data-kind={proposal.kind}
      data-state={proposal.state}
    >
      <div className="ch-card-head">
        <Icon name={PROPOSAL_ICONS[proposal.kind]} size={14} />
        <span className="ch-card-kind">{s[PROPOSAL_WORDS[proposal.kind]]}</span>
        {proposal.state !== 'open' && (
          <span className="ch-card-state" data-state={proposal.state}>
            {s[CLOSED_WORDS[proposal.state]](proposal.kind)}
          </span>
        )}
      </div>
      {proposal.routine !== null && (
        <div className="ch-card-body">
          <span className="ch-card-name">{proposal.routine.name}</span>
          <span className="ch-card-line">
            {scheduleWords(proposal.routine.schedule, language, a)}
          </span>
          <p className="ch-card-text">{proposal.routine.instruction}</p>
        </div>
      )}
      {proposal.kind === 'agent' &&
        proposal.agents.slice(0, 1).map((offered) => (
          <div key={offered.name} className="ch-card-body">
            <span className="ch-card-name">{offered.name}</span>
            {offered.role !== '' && <span className="ch-card-line">{offered.role}</span>}
            {offered.instructions !== '' && <p className="ch-card-text">{offered.instructions}</p>}
          </div>
        ))}
      {proposal.kind === 'team' && (
        <ul className="ch-team">
          {proposal.agents.map((offered, index) => {
            const text = (
              <span className="ch-team-text">
                <span className="ch-card-name">{offered.name}</span>
                {offered.role !== '' && <span className="ch-card-line">{offered.role}</span>}
              </span>
            );
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a proposal's members never reorder, and a pick is its place
                key={index}
                className="ch-team-member"
                data-member={index}
                data-left={partly && !madeNames.includes(offered.name) ? '' : undefined}
              >
                {open ? (
                  <Checkbox
                    checked={!left.includes(index)}
                    label={s.includeMember(offered.name)}
                    onCheckedChange={(on) =>
                      setLeft(on ? left.filter((entry) => entry !== index) : [...left, index])
                    }
                  >
                    {text}
                  </Checkbox>
                ) : (
                  text
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open ? (
        <div className="ch-card-actions">
          <Button
            variant="primary"
            size={28}
            loading={busy === 'accept'}
            disabled={proposal.kind === 'team' && picks.length === 0}
            data-action="accept"
            onClick={() => answer(true)}
          >
            {proposal.kind === 'team' && picks.length !== proposal.agents.length && picks.length > 0
              ? s.acceptCount(picks.length)
              : s.accept}
          </Button>
          <Button
            size={28}
            loading={busy === 'dismiss'}
            data-action="dismiss"
            onClick={() => answer(false)}
          >
            {s.dismiss}
          </Button>
        </div>
      ) : (
        proposal.state === 'accepted' && <Made proposal={proposal} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- briefings

/** Where a briefing starts: what it is and the time it covers. A quiet day is one quiet line. */
export function BriefingMark({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(chiefStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const team = useTeam();
  const briefing = team.briefings[subjectOf(item)];
  if (briefing === undefined) return <div className="ab-row ab-inset">{fallback}</div>;
  if (briefing.state === 'nothingNew') {
    return (
      <div className="ab-row ab-marker" data-briefing={briefing.id} data-state="nothingNew">
        <span className="ab-marker-note" title={item.notice.text}>
          {s.briefNothingNew}
        </span>
      </div>
    );
  }
  return (
    <div
      className="ab-row ab-marker ch-brief"
      data-briefing={briefing.id}
      data-state={briefing.state}
    >
      <span className="ch-event">
        <Icon name="calendar-clock" size={12} />
        <span className="ch-event-name">{s.briefing}</span>
        {/* Under an hour "since 5 min ago" reads oddly: the hour says it. */}
        <span className="ch-event-when">
          {Date.now() - briefing.since < 3_600_000
            ? s.briefSinceClock(clock(briefing.since, language))
            : s.briefSince(whenWords(briefing.since, Date.now(), language, a))}
        </span>
      </span>
      {briefing.state === 'writing' && <span className="ab-marker-note">{s.briefWriting}</span>}
      {briefing.state === 'failed' && <BriefingRetry briefing={briefing} failed={s.briefFailed} />}
    </div>
  );
}

const briefingsByTurn = new WeakMap<object, Map<string, Briefing>>();

/** The briefing a turn wrote, when it wrote one. */
function briefingOfTurn(turnId: string): Briefing | null {
  const all = teamStore.get().briefings;
  let known = briefingsByTurn.get(all);
  if (known === undefined) {
    known = new Map();
    for (const briefing of Object.values(all)) {
      if (briefing.turnId !== null) known.set(briefing.turnId, briefing);
    }
    briefingsByTurn.set(all, known);
  }
  return known.get(turnId) ?? null;
}

/** Under a briefing's words: each thing that needed the person, by the tag the words cite, one click away. */
export function BriefingJumps({ turnId }: { readonly turnId: string }) {
  const s = useStrings(chiefStrings);
  const briefing = useSyncExternalStore(teamStore.subscribe, () => briefingOfTurn(turnId));
  const state = useAgents();
  const team = useTeam();
  if (briefing === null || briefing.needsYou.length === 0) return null;
  const waiting = new Set(team.attention.items.map((entry) => entry.key));
  return (
    <div className="ab-row ab-agent ab-aside">
      <span className="ab-gutter" />
      <div className="ab-aside-body">
        <div className="ch-card" data-briefing-jumps={briefing.id}>
          <div className="ch-card-head">
            <Icon name="inbox" size={14} />
            <span className="ch-card-kind">{s.briefNeedsYou(briefing.needsYou.length)}</span>
          </div>
          <ul className="ch-jumps">
            {briefing.needsYou.map((entry) => {
              const agent = agentOf(state, entry.agentId);
              const done = !waiting.has(entry.key);
              return (
                <JumpRow
                  key={entry.key}
                  agent={agent}
                  text={entry.text}
                  tag={entry.tag}
                  kind={entry.kind}
                  done={done}
                  meta={
                    <>
                      {agent !== null && <span>{agent.name}</span>}
                      {done && <span>{s.answeredSince}</span>}
                    </>
                  }
                  onOpen={() => openWaiting(entry)}
                />
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- check-ins

/** The chief checks in: what happened while the person was away, each fact with where to look. */
export function CheckInCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  const team = useTeam();
  const checkIn = team.checkIns[subjectOf(item)];
  if (checkIn === undefined) return fallback;
  return (
    <div className="ch-card" data-check-in={checkIn.id}>
      <div className="ch-card-head">
        <Icon name="bell" size={14} />
        <span className="ch-card-kind">{s.checkIn}</span>
      </div>
      <ul className="ch-jumps">
        {checkIn.facts.map((fact) => {
          const agent = agentOf(state, fact.agentId);
          return (
            <JumpRow
              key={`${fact.cause}:${fact.subjectId}`}
              agent={agent}
              text={fact.text}
              kind={fact.cause}
              onOpen={() => openAt(fact.agentId, fact.threadId, fact.itemId)}
            />
          );
        })}
      </ul>
    </div>
  );
}
