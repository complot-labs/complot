import { useEffect } from 'react';
import type { Agent, AgentStatus } from '../../../shared/agents';
import { useStrings } from '../../lib/i18n';
import { Breadcrumb } from '../../ui/Breadcrumb';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Tab, TabList, TabPanel, Tabs } from '../../ui/Tabs';
import { SidePanelFrame, shell } from '../shell';
import './agents.css';
import './chief/chief.css';
import { AgentFace } from './AgentFace';
import { activityWords } from './activity';
import { CreateAgentDialog } from './CreateAgent';
import { chiefStrings } from './chief/strings';
import { useHolding } from './tabs';
import './commands';
import { AgentRoom } from './AgentRoom';
import { AgentDialogs } from './dialogs';
import { FirstRun } from './FirstRun';
import { ComputerTab, ComputerTools } from './panel/ComputerTab';
import { DetailsTab } from './panel/DetailsTab';
import { RoomDialog } from './rooms/RoomDialog';
import { MemberStack, membersOf } from './rooms/RoomRows';
import { RoomView } from './rooms/RoomView';
import { useAgentOpener } from './services';
import {
  type AgentsState,
  agentOf,
  reloadAgents,
  selectAgent,
  selectRoom,
  showPanelTab,
  useAgents,
  wireAgents,
} from './store';
import { type AgentsStrings, agentsStrings } from './strings';
import { chiefOf, shownRoom, useTeam, wireTeam } from './team';

/** The agent on screen: the selected one, else the chief of staff, else the first of the roster. */
function shownAgent(state: AgentsState): Agent | null {
  return agentOf(state, state.selectedId) ?? chiefOf(state) ?? state.agents[0] ?? null;
}

/** An agent's state in a word or two; nothing while it rests. */
function stateWords(status: AgentStatus | undefined, s: AgentsStrings): string | null {
  switch (status?.state) {
    case 'working':
      return activityWords(status, s);
    case 'waiting':
      return status.waitingFor === 'takeOver'
        ? s.asksTakeOver
        : status.waitingFor === 'review'
          ? s.asksReview
          : s.asksAnswer;
    case 'paused':
      return s.statePaused;
    case 'limited':
      return s.stateLimited;
    case 'failed':
      return s.stateFailed;
    default:
      return null;
  }
}

/** The quiet path in the title bar: the agent, and what it is doing. */
function AgentsBreadcrumb() {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const state = useAgents();
  const team = useTeam();
  const agent = shownAgent(state);
  const holding = useHolding(agent?.id ?? '');
  const room = shownRoom(state, team);
  if (room !== null) {
    const members = membersOf(room, state.agents);
    return (
      <Breadcrumb
        items={[
          <span key="room" className="ag-crumb">
            <MemberStack members={members} state={state} size={16} />
            <span>{room.name}</span>
          </span>,
          c.memberCount(members.length),
        ]}
      />
    );
  }
  if (agent === null) return null;
  const status = state.statuses[agent.id];
  const words = holding ? s.youAreInControl : stateWords(status, s);
  // The agent is its character and its name: the same small picture as in the roster.
  const who = (
    <span className="ag-crumb">
      <AgentFace agent={agent} status={status} size={16} hint={false} />
      <span>{agent.name}</span>
    </span>
  );
  return <Breadcrumb items={words === null ? [who] : [who, words]} />;
}

shell.registerSection({ id: 'agents', breadcrumb: AgentsBreadcrumb });

function Room({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { panelTab } = useAgents();
  return (
    <Tabs className="contents" value={panelTab} onValueChange={showPanelTab}>
      <SidePanelFrame
        label={s.panelLabel(agent.name)}
        tabs={
          <TabList label={s.panelLabel(agent.name)}>
            <Tab value="computer" icon="monitor">
              {s.computer}
            </Tab>
            <Tab value="details" icon="sliders">
              {s.details}
            </Tab>
          </TabList>
        }
        tools={panelTab === 'computer' ? <ComputerTools /> : undefined}
        panel={
          <>
            <TabPanel value="computer" className="ag-panel">
              <ComputerTab key={agent.id} agent={agent} />
            </TabPanel>
            <TabPanel value="details" className="ag-panel">
              <DetailsTab key={agent.id} agent={agent} />
            </TabPanel>
          </>
        }
      >
        <AgentRoom agent={agent} />
      </SidePanelFrame>
    </Tabs>
  );
}

/** The Agents section: the first-run screen, or the selected agent's room. */
export function AgentsMain() {
  const s = useStrings(agentsStrings);
  const state = useAgents();
  const team = useTeam();
  useEffect(wireAgents, []);
  useEffect(wireTeam, []);
  useAgentOpener();
  const agent = shownAgent(state);
  const selectedId = state.selectedId;
  const room = shownRoom(state, team);
  // A room that was deleted while it was remembered gives the screen back to the agent.
  const lostRoom = team.roomsRead && state.roomId !== null && room === null;
  useEffect(() => {
    if (lostRoom) selectRoom(null);
  }, [lostRoom]);

  // The roster marks what the room shows.
  useEffect(() => {
    if (agent !== null && agent.id !== selectedId) selectAgent(agent.id);
  }, [agent, selectedId]);

  return (
    <>
      {state.phase === 'error' && (
        <EmptyState
          icon="circle-alert"
          title={s.loadFailed}
          line={state.error}
          action={
            <Button size={28} variant="outline" onClick={() => void reloadAgents()}>
              {s.retry}
            </Button>
          }
        />
      )}
      {state.phase === 'ready' && agent === null && <FirstRun />}
      {state.phase === 'ready' && agent !== null && room === null && <Room agent={agent} />}
      {state.phase === 'ready' && agent !== null && room !== null && (
        <RoomView key={room.id} room={room} />
      )}
      <CreateAgentDialog />
      <RoomDialog />
      <AgentDialogs />
    </>
  );
}
