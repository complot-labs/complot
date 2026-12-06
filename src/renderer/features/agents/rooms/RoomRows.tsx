/** The rooms in the roster: a group of rows, each with its members' characters stacked. */
import type { Agent, Room } from '../../../../shared/agents';
import { ROOM_MEMBERS } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { confirm } from '../../../ui/ConfirmDialog';
import { ContextMenu } from '../../../ui/ContextMenu';
import { GroupLabel } from '../../../ui/GroupLabel';
import { IconButton } from '../../../ui/IconButton';
import { MenuItem, MenuSeparator } from '../../../ui/Menu';
import { shell } from '../../shell';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { chiefStrings } from '../chief/strings';
import { type AgentsState, selectRoom } from '../store';
import type { TeamState } from '../team';
import { openRoomDialog } from './RoomDialog';

/** A room's members that still exist, in its order. */
export function membersOf(room: Room, agents: readonly Agent[]): readonly Agent[] {
  return room.memberIds
    .map((id) => agents.find((agent) => agent.id === id))
    .filter((agent) => agent !== undefined);
}

/**
 * The members' characters side by side: the room at a glance. They never overlap: a
 * character is a silhouette, and two silhouettes over each other read as neither.
 */
export function MemberStack({
  members,
  state,
  size,
  live = false,
  most = ROOM_MEMBERS.max,
  cluster = false,
}: {
  readonly members: readonly Agent[];
  readonly state: AgentsState;
  readonly size: number;
  /** Each shows its state; otherwise they are portraits. */
  readonly live?: boolean;
  /** How many are drawn; a room holds few enough to show them all. */
  readonly most?: number;
  /** Two by two in the square a single character takes in the roster. */
  readonly cluster?: boolean;
}) {
  return (
    <span className="rm-stack" data-size={size} data-cluster={cluster ? '' : undefined}>
      {members.slice(0, most).map((agent) => (
        <AgentFace
          key={agent.id}
          agent={agent}
          status={live ? state.statuses[agent.id] : undefined}
          size={size}
          still={!live}
          hint={live}
          {...(live ? { who: agent.name } : {})}
        />
      ))}
    </span>
  );
}

function RoomRow({ room, state }: { readonly room: Room; readonly state: AgentsState }) {
  const s = useStrings(chiefStrings);
  const members = membersOf(room, state.agents);
  const selected = state.roomId === room.id;
  const working = members.filter((agent) => {
    const status = state.statuses[agent.id];
    if (status?.state !== 'working') return false;
    const talk = (state.conversations[agent.id] ?? []).find(
      (entry) => entry.thread.id === status.threadId,
    );
    return talk?.roomId === room.id;
  });
  const remove = async (): Promise<void> => {
    const sure = await confirm({
      title: s.deleteRoomAsk(room.name),
      body: s.deleteRoomLine,
      confirmLabel: s.deleteRoom,
      danger: true,
    });
    if (sure) void host.call('agents.removeRoom', { id: room.id }).catch(fail);
  };
  return (
    <ContextMenu
      menu={
        <>
          <MenuItem icon="pencil" onSelect={() => openRoomDialog(room)}>
            {s.editRoom}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" tone="danger" onSelect={() => void remove()}>
            {s.deleteRoom}
          </MenuItem>
        </>
      }
    >
      <div className="ag-row rm-row" data-room={room.id} data-selected={selected ? '' : undefined}>
        <button
          type="button"
          className="ag-row-hit"
          aria-current={selected ? 'true' : undefined}
          onClick={() => {
            selectRoom(room.id);
            shell.closeSidebarSheet();
          }}
        >
          <MemberStack members={members} state={state} size={16} most={4} cluster />
          <span className="ag-row-text">
            <span className="ag-row-line">
              <span className="ag-row-name">{room.name}</span>
            </span>
            <span className="ag-row-preview" data-tone={working.length > 0 ? 'busy' : undefined}>
              {working.length === 0
                ? members.map((agent) => agent.name).join(', ')
                : working.length === 1
                  ? s.answering(working[0]?.name ?? '')
                  : s.answeringMany(working.length)}
            </span>
          </span>
        </button>
      </div>
    </ContextMenu>
  );
}

/** The group: shown once there is a room, or enough agents to make one. */
export function RoomRows({
  state,
  team,
}: {
  readonly state: AgentsState;
  readonly team: TeamState;
}) {
  const s = useStrings(chiefStrings);
  if (team.rooms.length === 0 && state.agents.length < ROOM_MEMBERS.min) return null;
  return (
    <section className="ag-group" aria-label={s.rooms} data-group="rooms">
      <GroupLabel
        trailing={
          <IconButton
            label={s.newRoom}
            icon="plus"
            size={24}
            data-action="new-room"
            onClick={() => openRoomDialog()}
          />
        }
      >
        {s.rooms}
      </GroupLabel>
      {team.rooms.map((room) => (
        <RoomRow key={room.id} room={room} state={state} />
      ))}
      {/* Every list says when it is empty; its action is the + on the label. */}
      {team.rooms.length === 0 && <p className="ag-rooms-none">{s.noRooms}</p>}
    </section>
  );
}
