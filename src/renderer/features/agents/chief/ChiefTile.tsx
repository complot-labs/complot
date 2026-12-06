/**
 * The chief of staff on top of the roster: a tile a little larger than a row,
 * with its character, the mark that says it leads, the team in one line, and
 * the count of what waits for the person, which opens the list. Without a
 * chief, a quiet invitation stands in its place.
 */
import { type CSSProperties, useState } from 'react';
import type { Agent, AttentionItem, AttentionKind } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { ContextMenu } from '../../../ui/ContextMenu';
import { Dialog } from '../../../ui/Dialog';
import { Icon, type IconName } from '../../../ui/Icon';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { RelativeTime } from '../../../ui/RelativeTime';
import { AgentFace } from '../AgentFace';
import { fail, setPaused } from '../actions';
import { agentColor } from '../colors';
import { openAgentDialog } from '../dialogs';
import { type AgentsState, agentOf, openCreate, selectAgent } from '../store';
import { agentsStrings } from '../strings';
import { openAt, type TeamState, teamCount } from '../team';
import { JumpRow } from './JumpRow';
import { LeadMark } from './mark';
import { chiefPreset } from './preset';
import { type ChiefStrings, chiefStrings } from './strings';

/**
 * The team in one line: "2 working · 1 failed", or that all is quiet, which it says only
 * when nobody works, failed or is out of quota. `counted` means the number that waits for
 * the person is drawn beside the line (the tile's badge): the line then leaves it out, and
 * with nothing else to say it says how many wait ("1 needs you"). It never reads "Needs you"
 * alone: the group right under the tile is labelled with those words.
 */
export function teamWords(
  state: AgentsState,
  team: TeamState,
  s: ChiefStrings,
  counted = false,
): { readonly line: string; readonly needsYou: number } {
  const count = teamCount(state.agents, state.statuses, team.attention);
  const parts: string[] = [];
  if (count.working > 0) parts.push(s.teamWorking(count.working));
  if (count.failed > 0) parts.push(s.teamFailed(count.failed));
  if (count.limited > 0) parts.push(s.teamLimited(count.limited));
  if (count.needsYou > 0 && !counted) parts.push(s.teamNeedsYou(count.needsYou));
  const line =
    parts.length > 0
      ? parts.slice(0, 2).join(' · ')
      : count.needsYou > 0
        ? s.teamNeedsYou(count.needsYou)
        : s.teamQuiet;
  return { line, needsYou: count.needsYou };
}

export const KIND_ICONS: Readonly<Record<AttentionKind, IconName>> = {
  question: 'circle-help',
  approval: 'shield-check',
  takeOver: 'hand',
  proposal: 'lightbulb',
  routinePaused: 'circle-pause',
  signedOut: 'log-in',
};

export const KIND_WORDS = {
  question: 'kindQuestion',
  approval: 'kindApproval',
  takeOver: 'kindTakeOver',
  proposal: 'kindProposal',
  routinePaused: 'kindRoutinePaused',
  signedOut: 'kindSignedOut',
} as const satisfies Record<AttentionKind, keyof ChiefStrings>;

/** Everything that waits for the person, oldest first; each row lands where it is answered. */
export function AttentionList({
  state,
  items,
  onOpen,
}: {
  readonly state: AgentsState;
  readonly items: readonly AttentionItem[];
  readonly onOpen?: () => void;
}) {
  const s = useStrings(chiefStrings);
  if (items.length === 0) return <p className="ch-attention-none">{s.attentionEmpty}</p>;
  return (
    <ul className="ch-jumps" data-list="attention">
      {items.map((item) => {
        const agent = agentOf(state, item.agentId);
        return (
          <JumpRow
            key={item.key}
            agent={agent}
            text={item.text}
            kind={item.kind}
            meta={
              <>
                <Icon name={KIND_ICONS[item.kind]} size={12} />
                <span>{s[KIND_WORDS[item.kind]]}</span>
                {agent !== null && <span>{agent.name}</span>}
                <RelativeTime date={item.since} />
              </>
            }
            onOpen={() => {
              openAt(item.agentId, item.threadId, item.itemId);
              onOpen?.();
            }}
          />
        );
      })}
    </ul>
  );
}

/** Choosing who leads: any agent, or no one. */
function ReplaceDialog({
  state,
  chief,
  open,
  onClose,
}: {
  readonly state: AgentsState;
  readonly chief: Agent | null;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const s = useStrings(chiefStrings);
  const lead = (id: string | null): void => {
    onClose();
    void host.call('agents.setPrimary', { id }).catch(fail);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={s.replaceTitle}
      description={s.replaceLine}
      size="sm"
      actions={
        <Button size={32} onClick={onClose}>
          {s.cancel}
        </Button>
      }
    >
      <ul className="ch-pick" data-list="lead">
        {state.agents
          .filter((agent) => agent.id !== chief?.id)
          .map((agent) => (
            <li key={agent.id}>
              <button
                type="button"
                className="ch-pick-row"
                data-agent={agent.id}
                onClick={() => lead(agent.id)}
              >
                <AgentFace agent={agent} size={28} still hint={false} />
                <span className="ch-pick-text">
                  <span className="ch-pick-name">{agent.name}</span>
                  {agent.role !== '' && <span className="ch-pick-role">{agent.role}</span>}
                </span>
              </button>
            </li>
          ))}
        {chief !== null && (
          <li>
            <button type="button" className="ch-pick-row" data-agent="" onClick={() => lead(null)}>
              <span className="ch-pick-none">
                <Icon name="circle-slash" size={16} />
              </span>
              <span className="ch-pick-text">
                <span className="ch-pick-name">{s.noChief}</span>
              </span>
            </button>
          </li>
        )}
      </ul>
    </Dialog>
  );
}

/** With agents but no chief: the way to one, in the chief's place. */
function ChiefInvite({ state }: { readonly state: AgentsState }) {
  const s = useStrings(chiefStrings);
  return (
    <Menu
      side="bottom"
      align="start"
      trigger={
        <button type="button" className="ch-invite" data-action="add-chief">
          <span className="ch-invite-mark">
            <LeadMark />
          </span>
          <span className="ch-tile-text">
            <span className="ch-tile-name">{s.inviteTitle}</span>
            <span className="ch-tile-team">{s.inviteLine}</span>
          </span>
        </button>
      }
    >
      <MenuItem icon="plus" onSelect={() => openCreate(chiefPreset(s))}>
        {s.inviteCreate}
      </MenuItem>
      {state.agents.length > 0 && <MenuSeparator />}
      {state.agents.map((agent) => (
        <MenuItem
          key={agent.id}
          // Every row of the menu starts with a mark, so the names share one edge.
          leading={<AgentFace agent={agent} size={16} still hint={false} />}
          onSelect={() => void host.call('agents.setPrimary', { id: agent.id }).catch(fail)}
        >
          {agent.name}
        </MenuItem>
      ))}
    </Menu>
  );
}

export function ChiefTile({
  state,
  team,
  chief,
}: {
  readonly state: AgentsState;
  readonly team: TeamState;
  readonly chief: Agent | null;
}) {
  const s = useStrings(chiefStrings);
  const a = useStrings(agentsStrings);
  const [replacing, setReplacing] = useState(false);
  const [listing, setListing] = useState(false);
  if (chief === null) return state.agents.length === 0 ? null : <ChiefInvite state={state} />;

  const status = state.statuses[chief.id];
  const words = teamWords(state, team, s, true);
  const selected = state.roomId === null && state.selectedId === chief.id;
  const menu = (
    <>
      <MenuItem icon="pencil" onSelect={() => openAgentDialog('rename', chief)}>
        {a.rename}
      </MenuItem>
      <MenuItem
        icon={chief.paused ? 'play' : 'pause'}
        onSelect={() => void setPaused(chief, !chief.paused)}
      >
        {chief.paused ? a.resume : a.pause}
      </MenuItem>
      <MenuItem icon="replace" onSelect={() => setReplacing(true)}>
        {s.replaceChief}
      </MenuItem>
      <MenuItem icon="upload" onSelect={() => openAgentDialog('export', chief)}>
        {a.exportAgent}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="trash" tone="danger" onSelect={() => openAgentDialog('delete', chief)}>
        {a.deleteAgent}
      </MenuItem>
    </>
  );
  return (
    <>
      <ContextMenu menu={menu}>
        <div
          className="ch-tile"
          data-chief={chief.id}
          data-selected={selected ? '' : undefined}
          data-state={status?.state ?? 'idle'}
          style={{ '--ag-color': agentColor(chief.color) } as CSSProperties}
        >
          <button
            type="button"
            className="ch-tile-hit ag-row-hit"
            aria-current={selected ? 'true' : undefined}
            onClick={() => selectAgent(chief.id)}
          >
            <AgentFace agent={chief} status={status} size={40} />
            <span className="ch-tile-text">
              <span className="ch-tile-line">
                <span className="ch-tile-name">{chief.name}</span>
                <span className="ch-tile-role">{s.chiefOfStaff}</span>
              </span>
              <span className="ch-tile-team" data-team>
                {words.line}
              </span>
            </span>
          </button>
          {words.needsYou > 0 && (
            <Popover
              side="bottom"
              align="start"
              title={s.attentionTitle(team.attention.items.length)}
              open={listing}
              onOpenChange={setListing}
              className="ch-attention-pop"
              trigger={
                <button
                  type="button"
                  className="ch-needs"
                  data-action="attention"
                  aria-label={s.teamNeedsYou(words.needsYou)}
                >
                  {words.needsYou}
                </button>
              }
            >
              <AttentionList
                state={state}
                items={team.attention.items}
                onOpen={() => setListing(false)}
              />
            </Popover>
          )}
        </div>
      </ContextMenu>
      <ReplaceDialog
        state={state}
        chief={chief}
        open={replacing}
        onClose={() => setReplacing(false)}
      />
    </>
  );
}
