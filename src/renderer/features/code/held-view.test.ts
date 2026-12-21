import { describe, expect, it, vi } from 'vitest';
import type { View } from './state';

vi.mock('../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    call: async () => undefined,
    on: () => () => undefined,
    onStatus: () => () => undefined,
    status: 'connected',
  },
}));
vi.mock('../../lib/settings', () => ({
  getSetting: () => '',
  setSetting: async () => undefined,
}));

const { shownView } = await import('./held-view');

const a: View = { kind: 'thread', threadId: 'a' };
const b: View = { kind: 'thread', threadId: 'b' };

describe('the thread the screen draws', () => {
  it('is the one asked for when its conversation is here', () => {
    expect(shownView(b, a, true, false)).toBe(b);
  });

  it('keeps the picture on screen while the conversation of the next is read', () => {
    expect(shownView(b, a, false, false)).toBe(a);
    // Nothing on screen yet: nothing is drawn until the conversation comes.
    expect(shownView(b, null, false, false)).toBeNull();
  });

  it('draws the one asked for once the hold ran out, though its reading is slow', () => {
    expect(shownView(b, a, false, true)).toBe(b);
  });

  it('never holds what has nothing to read: a new thread, a run of several, one a Send just made', () => {
    const fresh: View = { kind: 'new' };
    const group: View = { kind: 'group', groupId: 'g' };
    const sent: View = { kind: 'thread', threadId: 'c', from: 'draft' };
    expect(shownView(fresh, a, false, false)).toBe(fresh);
    expect(shownView(group, a, false, false)).toBe(group);
    expect(shownView(sent, a, false, false)).toBe(sent);
  });
});
