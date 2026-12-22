/**
 * The chief of staff on top of the roster: a tile a little larger than a row,
 * with its character, the mark that says it leads, and the team in one line,
 * led by how many things wait for the person. Without a chief, a quiet
 * invitation stands in its place.
 */
import { useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { ContextMenu } from '../../../ui/ContextMenu';
import { Dialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { AgentFace } from '../AgentFace';
import { fail, setPaused } from '../actions';
import { agentPaint } from '../colors';
import { openAgentDialog } from '../dialogs';
import { DayPopover, useDay } from '../goals/DayPopover';
import { useThreadsAtWork } from '../goals/store';
import { useScreen } from '../place';
import { type AgentsState, openCreate, selectAgent } from '../store';
import { agentsStrings } from '../strings';
import { type TeamState, teamCount } from '../team';
import { LeadMark } from './mark';
import { chiefPreset } from './preset';
import { type ChiefStrings, chiefStrings } from './strings';

/**
 * The team in one line, two parts at most: how many things wait for the person, in words and
 * first ("1 thing needs you"), then what the team does ("2 working · 1 failed"); that all is
 * quiet only when nothing waits and nobody works, failed or is out of quota. The tile leaves the
 * count out (`counted`): the row "Needs you" right under it has that number, and opens it; and it
 * takes one part of what the team does when the day stands beside it (`parts`).
 */
export function teamWords(
  state: AgentsState,
  team: TeamState,
  s: ChiefStrings,
  {
    counted = true,
    parts: most = 2,
    threads = 0,
  }: {
    readonly counted?: boolean;
    readonly parts?: number;
    /** Threads of Code the agents have at work: they count as the team's. */
    readonly threads?: number;
  } = {},
): {
  readonly line: string;
  readonly needs: string | null;
  readonly rest: string;
  readonly needsYou: number;
  /** Nobody works, failed or is at a limit, and nothing waits. */
  readonly idle: boolean;
} {
  const count = teamCount(state.agents, state.statuses, team.attention, threads);
  const needs = counted && count.needsYou > 0 ? s.teamNeedsYou(count.needsYou) : null;
  const parts: string[] = [];
  if (count.working > 0) parts.push(s.teamWorking(count.working));
  if (count.failed > 0) parts.push(s.teamFailed(count.failed));
  if (count.limited > 0) parts.push(s.teamLimited(count.limited));
  const rest = parts.slice(0, needs === null ? most : 1).join(' ·\u00a0');
  const line =
    needs === null
      ? rest === ''
        ? count.needsYou > 0
          ? s.teamWaits
          : s.teamQuiet
        : rest
      : rest === ''
        ? needs
        : `${needs} ·\u00a0${rest}`;
  return {
    line,
    needs,
    rest,
    needsYou: count.needsYou,
    idle: count.needsYou === 0 && parts.length === 0,
  };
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
  // What came of the work ends its line.
  const day = useDay();
  const threads = useThreadsAtWork();
  const screen = useScreen();
  if (chief === null) return state.agents.length === 0 ? null : <ChiefInvite state={state} />;

  const status = state.statuses[chief.id];
  const done = day.filter((task) => task.state === 'done').length;
  const words = teamWords(state, team, s, { counted: false, parts: done > 0 ? 1 : 2, threads });
  // Where nothing else is to say, the day says it alone.
  const line = done > 0 && words.idle ? '' : words.line;
  const selected = screen === null && state.roomId === null && state.selectedId === chief.id;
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
          style={agentPaint(chief.color)}
        >
          <button
            type="button"
            className="ch-tile-hit ag-row-hit"
            aria-current={selected ? 'true' : undefined}
            aria-label={s.teamLine(chief.name, words.line)}
            onClick={() => selectAgent(chief.id)}
          />
          <span className="ch-tile-body">
            <AgentFace agent={chief} status={status} size={40} ringed />
            <span className="ch-tile-text">
              <span className="ch-tile-line">
                <span className="ch-tile-name">{chief.name}</span>
                <span className="ch-tile-role">{s.chiefOfStaff}</span>
              </span>
              <span className="ch-tile-team" data-team>
                {line}
                {line !== '' && done > 0 && ' ·\u00a0'}
                {done > 0 && <DayPopover day={day} label={s.teamDone(done)} />}
              </span>
            </span>
          </span>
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
