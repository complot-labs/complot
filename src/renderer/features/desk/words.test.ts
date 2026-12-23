import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Thread } from '../../../shared/sessions';
import { canGoToTerminal } from './from-chat';
import { pathsAsText } from './programs';

describe('files as text at a prompt', () => {
  it('quotes every path, and leaves room to go on', () => {
    expect(pathsAsText(['C:\\a b\\c.png'])).toBe('"C:\\a b\\c.png" ');
    expect(pathsAsText(['C:\\a.txt', 'D:\\b.txt'])).toBe('"C:\\a.txt" "D:\\b.txt" ');
    expect(pathsAsText([])).toBe('');
  });
});

describe('a thread that can go on in a terminal', () => {
  const thread = {
    id: 't1',
    providerId: 'claude',
    preview: 'Hello',
    archivedAt: null,
    state: 'idle',
    queued: [],
    scope: { kind: 'project', projectId: 'a' },
  } as unknown as Thread;
  const workspace = { projectId: 'a', state: 'ready' } as ThreadWorkspace;

  it('has a tool that runs in one, words said, a project, and rests', () => {
    expect(canGoToTerminal(thread, workspace)).toBe(true);
    expect(canGoToTerminal(thread, undefined)).toBe(true);
  });

  it.each([
    ['a tool of another kind', { providerId: 'demo' }],
    ['nothing said yet', { preview: null }],
    ['a turn under way', { state: 'running' }],
    ['a question open', { state: 'waiting' }],
    ['a message in the queue', { queued: [{ id: 'q' }] }],
    ['archived', { archivedAt: 1 }],
  ])('not with %s', (_, change) => {
    expect(canGoToTerminal({ ...thread, ...change } as unknown as Thread, workspace)).toBe(false);
  });

  it('not without a project', () => {
    const loose = { ...thread, scope: { kind: 'none' } } as unknown as Thread;
    expect(canGoToTerminal(loose, undefined)).toBe(false);
  });
});
