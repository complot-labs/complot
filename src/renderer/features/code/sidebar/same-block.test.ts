import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { RunGroup } from '../../../../shared/code-groups';
import type { Project } from '../../../../shared/projects';
import type { Thread } from '../../../../shared/sessions';
import type { ProjectBlockProps } from './ProjectBlock';
import { sameBlock } from './same-block';

/*
 * A project's block in the sidebar is drawn again only for what it shows: a change in another
 * project leaves it alone, and nothing of its own is ever left stale.
 */

const project = { id: 'p1', name: 'one' } as unknown as Project;
const thread = (id: string): Thread => ({ id, title: id }) as unknown as Thread;
const workspace = (threadId: string): ThreadWorkspace =>
  ({ threadId, pinned: false }) as unknown as ThreadWorkspace;

const a = thread('a');
const b = thread('b');
const wa = workspace('a');
const wb = workspace('b');
const onToggle = (): void => undefined;
const onPick = (): void => undefined;

const props = (over: Partial<ProjectBlockProps> = {}): ProjectBlockProps => ({
  group: { project, threads: [a, b], hidden: 0 },
  collapsed: false,
  renaming: null,
  openId: null,
  chosen: new Set(),
  workspaces: new Map([
    ['a', wa],
    ['b', wb],
    ['z', workspace('z')],
  ]),
  pullRequests: new Map(),
  drop: null,
  onToggle,
  onPick,
  runs: { byThread: new Map(), threads: new Map(), providers: [], openGroupId: null },
  ...over,
});

describe('a project block in the sidebar', () => {
  it('is left alone by what happens in another project', () => {
    const before = props();
    // Every list is built again for any change: only what is inside counts.
    expect(sameBlock(before, props())).toBe(true);
    expect(sameBlock(before, props({ openId: 'z' }))).toBe(true);
    expect(sameBlock(props({ openId: 'y' }), props({ openId: 'z' }))).toBe(true);
    expect(sameBlock(before, props({ renaming: 'thread:z' }))).toBe(true);
    expect(sameBlock(before, props({ renaming: 'project:p2' }))).toBe(true);
    expect(sameBlock(before, props({ chosen: new Set(['z']) }))).toBe(true);
    const elsewhere = new Map(before.workspaces);
    elsewhere.set('z', workspace('z'));
    elsewhere.delete('gone');
    expect(sameBlock(before, props({ workspaces: elsewhere }))).toBe(true);
  });

  it('is drawn again for anything of its own', () => {
    const before = props();
    const draws = (over: Partial<ProjectBlockProps>): boolean => !sameBlock(before, props(over));
    expect(draws({ group: { project, threads: [a, { ...b }], hidden: 0 } })).toBe(true);
    expect(draws({ group: { project, threads: [b, a], hidden: 0 } })).toBe(true);
    expect(draws({ group: { project, threads: [a], hidden: 0 } })).toBe(true);
    expect(draws({ group: { project, threads: [a, b], hidden: 1 } })).toBe(true);
    expect(draws({ group: { project: { ...project }, threads: [a, b], hidden: 0 } })).toBe(true);
    expect(draws({ collapsed: true })).toBe(true);
    expect(draws({ drop: 'before' })).toBe(true);
    expect(draws({ openId: 'a' })).toBe(true);
    expect(sameBlock(props({ openId: 'a' }), props({ openId: 'z' }))).toBe(false);
    expect(draws({ renaming: 'thread:b' })).toBe(true);
    expect(draws({ renaming: 'project:p1' })).toBe(true);
    expect(draws({ chosen: new Set(['b']) })).toBe(true);
    expect(sameBlock(props({ chosen: new Set(['b']) }), props())).toBe(false);
    const pinned = new Map(before.workspaces);
    pinned.set('a', { ...wa, pinned: true });
    expect(draws({ workspaces: pinned })).toBe(true);
    expect(draws({ pullRequests: new Map([['b', { state: 'open' }]]) as never })).toBe(true);
  });

  it('follows the whole pick while one of its rows is picked', () => {
    // A picked row's menu acts on every thread picked, also those of another project.
    const one = props({ chosen: new Set(['a', 'z']) });
    expect(sameBlock(one, props({ chosen: new Set(['a', 'y']) }))).toBe(false);
    expect(sameBlock(one, props({ chosen: one.chosen }))).toBe(true);
  });

  it('is asked whole while it shows the runs of one request', () => {
    const group = { id: 'g', runs: [] } as unknown as RunGroup;
    const runs = {
      byThread: new Map([['a', { group }]]),
      threads: new Map(),
      providers: [],
      openGroupId: null,
    };
    const before = props({ runs });
    expect(sameBlock(before, { ...before })).toBe(true);
    expect(sameBlock(before, props({ runs }))).toBe(false);
    expect(sameBlock(before, { ...before, runs: { ...runs, openGroupId: 'g' } })).toBe(false);
  });
});
