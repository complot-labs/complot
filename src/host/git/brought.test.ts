import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitService } from './service';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

/*
 * What is the thread's own work in a copy that was given the project folder's uncommitted files.
 * Real repositories, brought to the way a thread's start does it.
 */

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close();
});

interface Copied {
  readonly box: Sandbox;
  readonly service: GitService;
  /** The project's folder, and the thread's copy of it. */
  readonly root: string;
  readonly copy: string;
  /** Whether the copy holds only what was brought to it, and what the header would do. */
  readonly look: () => Promise<{ brought: boolean; action: string }>;
}

async function copied(): Promise<Copied> {
  const box = sandbox();
  closers.push(() => box.cleanup());
  const { service, close } = gitService(box);
  closers.push(close);
  const root = box.repo('shop');
  box.git(root, 'remote', 'add', 'origin', box.bare());
  box.write(root, 'notes.md', 'one\ntwo\nthree\nfour\nfive\n');
  box.write(root, 'gone.md', 'to be deleted\n');
  box.git(root, 'add', '--all');
  box.git(root, 'commit', '--quiet', '-m', 'Notes');
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  // Work in progress in the folder: an edit, a new file, a file that is gone.
  box.write(root, 'src/app.ts', 'export const answer = 43;\n');
  box.write(root, 'src/new.ts', 'export const fresh = true;\n');
  rmSync(join(root, 'gone.md'));
  const made = await service.createWorktree({
    folder: root,
    operationId: null,
    slug: 'hello',
    baseRef: null,
    threadId: 'thread-1',
    fetch: true,
  });
  const copy = made.worktree.path;
  await service.bringChanges(root, copy, box.git(root, 'rev-parse', 'HEAD'));
  const look = async () => {
    const status = await service.status(copy, true);
    const { action, facts } = await service.nextStep(copy);
    expect(facts.changes.files).toBe(status.totals.files);
    const brought = await service.hasOnlyBrought(status);
    expect(facts.brought ?? false).toBe(brought && facts.aheadOfBase === 0);
    return { brought, action };
  };
  return { box, service, root, copy, look };
}

const THEIRS = { brought: true, action: 'nothing' };
const OWN = { brought: false, action: 'commitPush' };

describe('the work a copy came with', { timeout: 120_000 }, () => {
  it('is not the thread’s while nobody touched it, staged by a refused commit or not', async () => {
    const { box, copy, look } = await copied();
    expect(await look()).toEqual(THEIRS);
    box.git(copy, 'add', '--all');
    expect(await look()).toEqual(THEIRS);
  });

  it('is with the thread’s own as soon as there is any: a new file, an edit, a deletion', async () => {
    const { box, copy, look } = await copied();
    box.write(copy, 'src/more.ts', 'export {};\n');
    expect(await look()).toEqual(OWN);
    rmSync(join(copy, 'src', 'more.ts'));
    expect(await look()).toEqual(THEIRS);
    box.write(copy, 'src/app.ts', 'export const answer = 44;\n');
    expect(await look()).toEqual(OWN);
    // Undone: the same words again, written at another time.
    box.write(copy, 'src/app.ts', 'export const answer = 43;\n');
    expect(await look()).toEqual(THEIRS);
    rmSync(join(copy, 'src', 'new.ts'));
    box.write(copy, 'gone.md', 'to be deleted\n');
    box.write(copy, 'src/app.ts', 'export const answer = 42;\n');
    // Back to the commit: nothing is changed, so nothing was brought either.
    expect((await look()).brought).toBe(false);
  });

  it('stays the folder’s while it goes on there: edited further, or committed', async () => {
    const { box, root, look } = await copied();
    box.write(root, 'src/app.ts', 'export const answer = 45;\n');
    box.write(root, 'src/new.ts', 'export const fresh = false;\n');
    expect(await look()).toEqual(THEIRS);
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', 'Done in the folder');
    expect(await look()).toEqual(THEIRS);
  });

  it('is offered once the folder let go of any of it: the copy is the only one that has it', async () => {
    const { box, root, look } = await copied();
    box.git(root, 'restore', 'src/app.ts');
    expect(await look()).toEqual(OWN);
    box.write(root, 'src/app.ts', 'export const answer = 43;\n');
    expect(await look()).toEqual(THEIRS);
    rmSync(join(root, 'src', 'new.ts'));
    expect(await look()).toEqual(OWN);
  });

  it('is as today once the thread committed, on purpose or not', async () => {
    const { box, service, copy, look } = await copied();
    const plan = await service.nextStep(copy);
    expect(plan).toMatchObject({ action: 'nothing', reason: 'brought' });
    const result = await service.ship(
      copy,
      { ...plan, action: 'commit' },
      {
        operationId: null,
        threadId: null,
        newBranch: null,
        branchName: null,
        commitMessage: { subject: 'Take them along', body: '' },
        pullRequest: null,
        draft: null,
        paths: ['src/app.ts'],
      },
    );
    expect(result).toMatchObject({ ok: true, next: { action: 'commitPush' } });
    expect(box.git(copy, 'log', '-1', '--format=%s')).toBe('Take them along');
    expect((await look()).action).toBe('commitPush');
  });

  it('is nobody’s to guess about in a copy it was not noted for', async () => {
    const { box, service, root } = await copied();
    expect(await service.hasOnlyBrought(await service.status(root, true))).toBe(false);
    const { worktree } = await service.createWorktree({
      folder: root,
      operationId: null,
      slug: 'other',
      baseRef: null,
      threadId: 'thread-2',
      fetch: true,
    });
    box.write(worktree.path, 'src/app.ts', 'export const answer = 43;\n');
    expect((await service.nextStep(worktree.path)).action).toBe('commitPush');
  });
});
