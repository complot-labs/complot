import { Suspense, useEffect } from 'react';
import type { Agent } from '../../../shared/agents';
import { useStrings } from '../../lib/i18n';
import { lazyPart } from '../../lib/parts';
import { useSetting } from '../../lib/settings';
import { Breadcrumb } from '../../ui/Breadcrumb';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Tab, TabList, TabPanel, Tabs } from '../../ui/Tabs';
import { SidePanelFrame, shell, useNamedByHeader } from '../shell';
import { FirstPictureHold, useHoldFirstPicture } from '../shell/first-picture';
import './agents.css';
import './chief/chief.css';
import './goals/goals.css';
import { AgentFace } from './AgentFace';
import { CreateAgentDialog } from './CreateAgent';
import './commands';
import { AgentRoom } from './AgentRoom';
import { AgentDialogs } from './dialogs';
import { FirstRun } from './FirstRun';
import { ReadyTeamsDialog } from './goals/ReadyTeams';
import { NeedsScreen } from './needs/NeedsScreen';
import { BrowserTab, BrowserTools } from './panel/BrowserTab';
import { DetailsTab } from './panel/DetailsTab';
import { useScreen } from './place';
import { RoomDialog } from './rooms/RoomDialog';
import { MemberStack, membersOf } from './rooms/RoomRows';
import { RoomView } from './rooms/RoomView';
import { wireLifeAnswers } from './schedule/life-answers';
import { scheduleStrings } from './schedule/strings';
import { AgentsFoot, useAgentOpener } from './services';
import { AgentStage } from './stage/AgentStage';
import { useStagePage } from './stage/stage';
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
import { agentsStrings } from './strings';
import { chiefOf, shownRoom, useTeam, wireTeam } from './team';

/** The Schedule, from its own chunk, read ahead while the window starts (`lib/parts`). */
const ScheduleScreen = lazyPart(() => import('./schedule/ScheduleScreen'));

/** The agent on screen: the selected one, else the chief of staff, else the first of the roster. */
export function shownAgent(state: AgentsState): Agent | null {
  return agentOf(state, state.selectedId) ?? chiefOf(state) ?? state.agents[0] ?? null;
}

/** The window's own name: what the title is when nothing is open. */
const PRODUCT = 'Complot';

/**
 * The quiet path in the title bar: the agent or the room that is open, and nothing else.
 * Its header is where the name is read, so while that header is on screen the path leaves
 * the name out; an agent lives nowhere but in the section, so the path is then empty. What
 * the agent is doing is said where it happens: its roster row, its thread and the dock.
 * The window title names what is open while the Agents section is the one on screen.
 */
function AgentsBreadcrumb() {
  const state = useAgents();
  const team = useTeam();
  const section = useSetting('workspace.section');
  const agent = shownAgent(state);
  const room = shownRoom(state, team);
  const headed = useNamedByHeader('agents');
  const screen = useScreen();
  const w = useStrings(scheduleStrings);
  const s = useStrings(agentsStrings);
  const name =
    screen === 'schedule'
      ? w.schedule
      : screen === 'needs'
        ? s.needsYou(team.attention.items.length)
        : (room?.name ?? agent?.name ?? null);

  useEffect(() => {
    if (section !== 'agents') return;
    document.title = name === null ? PRODUCT : `${name} \u2014 ${PRODUCT}`;
    return () => {
      document.title = PRODUCT;
    };
  }, [section, name]);

  // Both say their name on their own page.
  if (screen !== null) return <Breadcrumb items={[<span key={screen}>{name}</span>]} headed />;
  if (room !== null) {
    return (
      <Breadcrumb
        items={[
          <span key="room" className="ag-crumb">
            <MemberStack members={membersOf(room, state.agents)} state={state} size={16} most={3} />
            <span>{room.name}</span>
          </span>,
        ]}
        headed={headed}
      />
    );
  }
  if (agent === null) return null;
  // The agent is its character and its name: the same small picture as in the roster.
  const who = (
    <span className="ag-crumb">
      <AgentFace agent={agent} status={state.statuses[agent.id]} size={16} hint={false} />
      <span>{agent.name}</span>
    </span>
  );
  return <Breadcrumb items={[who]} headed={headed} />;
}

shell.registerSection({ id: 'agents', breadcrumb: AgentsBreadcrumb, sidebarFoot: AgentsFoot });
// Keep and End on a "Keep it?" card in the room reach the engine.
wireLifeAnswers();

function Room({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const stagePage = useStagePage(agent.id);
  const label = s.panelLabel(agent.name);
  const { panelTab } = useAgents();
  // Its computer, large, fills the room in place of the conversation and its panel. They stay
  // as they were underneath (the same page of cards, the same place in the thread), so "Back to
  // chat" finds them exactly so.
  return (
    <>
      {stagePage !== null && <AgentStage key={agent.id} agent={agent} tabId={stagePage} />}
      <div className={stagePage === null ? 'contents' : 'hidden'}>
        <AgentRoom
          agent={agent}
          frame={(conversation) => (
            <Tabs className="contents" value={panelTab} onValueChange={showPanelTab}>
              <SidePanelFrame
                label={label}
                tools={panelTab === 'browser' ? <BrowserTools agent={agent} /> : undefined}
                tabs={
                  <TabList label={label}>
                    <Tab value="browser" icon="globe">
                      {s.browser}
                    </Tab>
                    <Tab value="details" icon="sliders">
                      {s.details}
                    </Tab>
                  </TabList>
                }
                panel={
                  <>
                    <TabPanel value="browser" className="ag-panel">
                      <BrowserTab key={agent.id} agent={agent} />
                    </TabPanel>
                    <TabPanel value="details" className="ag-panel">
                      <DetailsTab key={agent.id} agent={agent} />
                    </TabPanel>
                  </>
                }
              >
                {conversation}
              </SidePanelFrame>
            </Tabs>
          )}
        />
      </div>
    </>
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
  const screen = useScreen();
  // On the way in, the window waits for the roster and what it opens on (a room is known
  // once the rooms are read: before that the agent's own room would show, then give way).
  useHoldFirstPicture(state.phase === 'loading' || (state.roomId !== null && !team.roomsRead));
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
      {/* These stand in place of the room; the room stays as it was underneath. */}
      {screen === 'schedule' && (
        <Suspense fallback={<FirstPictureHold />}>
          <ScheduleScreen />
        </Suspense>
      )}
      {screen === 'needs' && <NeedsScreen />}
      <div className={screen === null ? 'contents' : 'hidden'}>
        {state.phase === 'ready' && agent === null && <FirstRun />}
        {state.phase === 'ready' && agent !== null && room === null && <Room agent={agent} />}
        {state.phase === 'ready' && agent !== null && room !== null && (
          <RoomView key={room.id} room={room} />
        )}
      </div>
      <CreateAgentDialog />
      <RoomDialog />
      <ReadyTeamsDialog />
      <AgentDialogs />
    </>
  );
}
