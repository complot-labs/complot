import { describe, expect, it } from 'vitest';
import type { Room } from '../../../../shared/agents';
import { agentsStrings } from '../strings';
import { roomsLostWith } from './lost';

const room = (name: string, memberIds: string[]): Room => ({
  id: name,
  name,
  memberIds,
  hostId: memberIds[0] ?? '',
  createdAt: 0,
  updatedAt: 0,
});

describe('rooms lost with an agent', () => {
  it('names the rooms the agent leaves with one member, which go with it', () => {
    const rooms = [
      room('Harbor desk', ['research', 'scout']),
      room('Tide watch', ['vera', 'research', 'scout']),
      room('Quay', ['vera', 'research']),
    ];
    expect(roomsLostWith(rooms, 'scout').map((r) => r.name)).toEqual(['Harbor desk']);
    expect(roomsLostWith(rooms, 'research').map((r) => r.name)).toEqual(['Harbor desk', 'Quay']);
    expect(roomsLostWith(rooms, 'nobody')).toEqual([]);
  });

  it('says so in the delete dialog, in both languages', () => {
    expect(agentsStrings.en.deleteRooms(['Harbor desk'])).toBe(
      'The room Harbor desk is deleted too: it would be left with one member.',
    );
    expect(agentsStrings.en.deleteRooms(['Harbor desk', 'Quay'])).toBe(
      'The rooms Harbor desk, Quay are deleted too: each would be left with one member.',
    );
    expect(agentsStrings.es.deleteRooms(['Harbor desk'])).toBe(
      'También se elimina la sala Harbor desk: le quedaría un solo miembro.',
    );
    expect(agentsStrings.es.deleteRooms(['Harbor desk', 'Quay'])).toBe(
      'También se eliminan las salas Harbor desk, Quay: a cada una le quedaría un solo miembro.',
    );
  });
});
