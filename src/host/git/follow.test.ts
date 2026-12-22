import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitStatus } from '../../shared/git';
import { GitRunner } from './runner';
import type { GitServiceOptions } from './service';
import { overSsh } from './sync';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

/*
 * What following a folder costs, and the fetch in the background: one read of the status serves
 * everyone who asks, and a project's remote is fetched only while it is on screen.
 */

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) {
    // A git that was stopped lets go of its folder a moment later.
    for (let attempt = 0; ; attempt++) {
      try {
        box.cleanup();
        break;
      } catch (error) {
        if (attempt >= 10) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }
});

function setup(overrides: Partial<GitServiceOptions> = {}) {
  const box = sandbox();
  boxes.push(box);
  const test = gitService(box, overrides);
  closers.push(test.close);
  const root = box.repo('widgets');
  const bare = box.bare();
  box.git(root, 'remote', 'add', 'origin', bare);
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  return { box, root, bare, ...test };
}

const settings = (fetchMinutes: number): GitServiceOptions['settings'] => ({
  branchPrefix: () => '',
  fetchMinutes: () => fetchMinutes,
  worktreeCleanup: () => 'whenSafe',
});

describe('following a folder', { timeout: 120_000 }, () => {
  it('reads the status once for everyone when files change, the next step included', async () => {
    const { box, root, service, events } = setup();
    const changed = () => events.filter((event) => event.event === 'statusChanged').length;
    service.watchFor('window:1', [root]);
    await service.nextStep(root);
    // The watcher stands once the first change is heard; what stood before it is read again.
    box.write(root, 'one.txt', 'one\n');
    // The first one said may come of a read that began before the file was there: the next has it.
    const said = () =>
      (
        events.findLast((event) => event.event === 'statusChanged')?.payload as
          | GitStatus
          | undefined
      )?.totals.files;
    await expect.poll(said, { timeout: 60_000 }).toBe(1);
    expect((await service.nextStep(root)).facts.changes.files).toBe(1);

    const ran = vi.spyOn(GitRunner.prototype, 'run');
    const before = changed();
    box.write(root, 'two.txt', 'two\n');
    await expect.poll(changed, { timeout: 60_000 }).toBeGreaterThan(before);
    const [plan, status] = await Promise.all([service.nextStep(root), service.status(root)]);
    expect(plan.facts.changes.files).toBe(2);
    expect(plan).toMatchObject({ action: 'commitPush', newBranch: true });
    expect(status.totals.files).toBe(2);
    // The watcher's own three commands, whatever the window asks after them.
    expect(ran.mock.calls.map(([call]) => call.args[0])).toEqual(['status', 'diff', 'diff']);
    // Who asks once and hears nothing afterwards is never given an answer of a moment ago.
    ran.mockClear();
    expect((await service.status(root, true)).totals.files).toBe(2);
    expect(ran.mock.calls.map(([call]) => call.args[0])).toContain('status');
    // Nor one that began before it asked, which may have passed a file written since.
    ran.mockClear();
    await Promise.all([service.status(root, true), service.status(root, true)]);
    expect(ran.mock.calls.filter(([call]) => call.args[0] === 'status')).toHaveLength(2);

    // A commit made outside the app moves what stands: the step is worked out anew.
    ran.mockRestore();
    const committed = changed();
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', 'Two files');
    await expect.poll(changed, { timeout: 60_000 }).toBeGreaterThan(committed);
    await expect
      .poll(async () => (await service.nextStep(root)).action, { timeout: 60_000 })
      .toBe('push');

    // Nobody looks any more: a change is not read.
    service.watchFor('window:1', []);
    const rested = vi.spyOn(GitRunner.prototype, 'run');
    box.write(root, 'three.txt', 'three\n');
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(rested).not.toHaveBeenCalled();
  });
});

describe('the fetch in the background', { timeout: 120_000 }, () => {
  it('fetches the project on screen, and forgets nothing the remote no longer has', async () => {
    const { box, root, bare, service, events } = setup({
      settings: settings(5),
      fetchLookMs: 50,
    });
    const fetched = () => events.filter((event) => event.event === 'fetched').length;
    box.git(root, 'push', '--quiet', 'origin', 'main:refs/heads/old');
    box.git(root, 'fetch', '--quiet');
    // The person's own fetch counts: nothing is due yet.
    service.watchFor('window:1', [], root);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(fetched()).toBe(0);

    const other = join(box.dir, 'other');
    box.git(box.dir, 'clone', '--quiet', bare, other);
    box.write(other, 'remote.txt', 'from another machine\n');
    box.git(other, 'add', '--all');
    box.git(other, 'commit', '--quiet', '-m', 'Remote work');
    box.git(other, 'push', '--quiet', 'origin', 'main', ':refs/heads/old');
    const head = box.git(other, 'rev-parse', 'HEAD');
    rmSync(join(root, '.git', 'FETCH_HEAD'), { force: true });
    await expect.poll(fetched, { timeout: 60_000 }).toBe(1);
    expect(box.git(root, 'rev-parse', 'origin/main')).toBe(head);
    expect(box.git(root, 'rev-parse', '--verify', 'origin/old')).toMatch(/^[0-9a-f]{40}$/);
    // The folder itself did not move.
    expect(box.git(root, 'rev-parse', 'HEAD')).not.toBe(head);
    expect(box.git(root, 'status', '--porcelain')).toBe('');

    // Not again before the period is over, and never for a window that shows no project.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(fetched()).toBe(1);
  });

  it('says nothing when the remote cannot be reached, and rests while nothing is shown', async () => {
    const { box, root, service, events } = setup({ settings: settings(5), fetchLookMs: 50 });
    box.git(root, 'remote', 'set-url', 'origin', join(box.dir, 'nowhere.git'));
    const ran = vi.spyOn(GitRunner.prototype, 'run');
    const fetches = () => ran.mock.calls.filter(([call]) => call.args[0] === 'fetch').length;
    service.watchFor('window:1', [], root);
    await expect.poll(fetches, { timeout: 60_000 }).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 600));
    // One try a period, however it ended.
    expect(fetches()).toBe(1);
    expect(events.filter((event) => event.event === 'fetched')).toEqual([]);

    service.watchFor('window:1', [], null);
    ran.mockClear();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(ran).not.toHaveBeenCalled();
  });

  it('tells an ssh address from a web one and from a folder', () => {
    expect(
      ['git@github.com:acme/widgets.git', 'ssh://git@host/x.git', 'work:x.git'].map(overSsh),
    ).toEqual([true, true, true]);
    expect(
      ['https://github.com/acme/widgets.git', 'C:\\code\\x.git', 'C:/code/x.git', '../x'].map(
        overSsh,
      ),
    ).toEqual([false, false, false, false]);
  });
});
