import { describe, expect, it } from 'vitest';
import { listsSessions, sessionsFrom } from './earlier.ts';

describe('session/list', () => {
  it('is offered only when the agent lists and can open a session again', () => {
    expect(listsSessions({ loadSession: true, sessionCapabilities: { list: {} } })).toBe(true);
    expect(listsSessions({ sessionCapabilities: { list: {}, resume: {} } })).toBe(true);
    expect(listsSessions({ sessionCapabilities: { list: {} } })).toBe(false);
    expect(listsSessions({ loadSession: true, sessionCapabilities: { resume: {} } })).toBe(false);
    expect(listsSessions(undefined)).toBe(false);
  });

  it('reads the folder’s sessions as the agent names them', () => {
    const answer = {
      sessions: [
        {
          sessionId: 'ses_1',
          cwd: 'C:\\Work\\Shop\\',
          title: 'Fix login',
          updatedAt: '2026-12-15T10:00:00Z',
        },
        { sessionId: 'ses_2', cwd: 'C:/work/shop', title: null },
        { sessionId: 'ses_3', cwd: 'C:\\elsewhere', title: 'Other folder' },
        { cwd: 'C:\\work\\shop', title: 'No id' },
      ],
      nextCursor: null,
    };
    expect(sessionsFrom(answer, 'C:\\work\\shop')).toEqual([
      { id: 'ses_1', title: 'Fix login', updatedAt: Date.parse('2026-12-15T10:00:00Z') },
      { id: 'ses_2', title: null, updatedAt: null },
    ]);
    expect(sessionsFrom(null, 'C:\\work\\shop')).toEqual([]);
    expect(sessionsFrom({ sessions: 'none' }, 'C:\\work\\shop')).toEqual([]);
  });
});
