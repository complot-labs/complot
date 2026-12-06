/** The rooms deleting an agent also deletes: those it would leave below a room's fewest members. */
import { ROOM_MEMBERS, type Room } from '../../../../shared/agents';

export function roomsLostWith(rooms: readonly Room[], agentId: string): Room[] {
  return rooms.filter(
    (room) => room.memberIds.includes(agentId) && room.memberIds.length - 1 < ROOM_MEMBERS.min,
  );
}
