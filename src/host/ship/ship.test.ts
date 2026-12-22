import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Notice, SessionControl, Thread } from '../../shared/sessions';
import type { WatchAction } from '../../shared/ship';
import { gitService, type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { FakeGitHub } from '../hosting/testing/fake-github';
import { type HostingHarness, hostingService } from '../hosting/testing/harness';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { type TestHub, testHub } from '../tools/testing';
import type { ApprovalDecision, ApprovalRequest } from '../tools/types';
import { PULL_REQUEST_TOOLSET, pullRequestToolset } from './tools';
import { ShipWatch, shipMigrations } from './watch';

/**
 * The ship domain against the real things it stands on: git in a throwaway
 * repository whose remote is a local bare repository, the hosting service
 * talking to the local stand-in for the API, and the tool hub. Nothing leaves
 * this machine.
 */

const TOKEN = 'made-up-token-for-tests';
let fake: FakeGitHub;
const closers: (() => void | Promise<void>)[] = [];
const boxes: Sandbox[] = [];

beforeAll(async () => {
  fake = await FakeGitHub.start();
  fake.addToken(TOKEN, 'pat');
  process.env.COMPLOT_TEST_GITHUB_API = fake.url;
});
afterAll(async () => {
  delete process.env.COMPLOT_TEST_GITHUB_API;
  await fake.close();
});
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  for (const box of boxes.splice(0)) box.cleanup();
});

interface World {
  box: Sandbox;
  root: string;
  bare: string;
  name: string;
  git: ReturnType<typeof gitService>;
  hosting: HostingHarness;
  hub: TestHub;
  thread: Thread;
  /** What the tools' questions are answered with; each question is recorded. */
  answer: { decision: ApprovalDecision; asked: ApprovalRequest[] };
  access: { risk: 'none' | 'unrestricted' };
  call(tool: string, input: unknown): Promise<{ text: string; isError: boolean }>;
}

let counter = 0;

async function world(options: { connect?: boolean } = {}): Promise<World> {
  const box = sandbox();
  boxes.push(box);
  const name = `ship${++counter}`;
  const bare = box.bare('acme', name);
  fake.addRepo('acme', name, { bare });
  const root = box.repo(name);
  box.git(root, 'remote', 'add', 'origin', bare);
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');

  let inspect: ReturnType<typeof gitService>['service']['inspect'] | null = null;
  const hosting = hostingService(box.dir, fake.url, {
    inspect: (folder) => {
      if (inspect === null) throw new Error('not ready');
      return inspect(folder);
    },
    watchTiming: { fastMs: 40, maxMs: 120, offlineMs: 100 },
  });
  closers.push(hosting.close);
  if (options.connect ?? true) await hosting.service.connect('token', TOKEN);
  const git = gitService(box, { hosting: () => hosting.service.forGit });
  closers.push(git.close);
  inspect = (folder) => git.service.inspect(folder);

  const thread: Thread = {
    id: `thread-${counter}`,
    scope: { kind: 'scratch' },
    title: 'Work',
    titleSource: 'person',
    providerId: 'demo',
    controls: { access: 'ask' },
    cwd: root,
    state: 'idle',
    pendingRequestId: null,
    unread: false,
    preview: null,
    queued: [],
    context: null,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
  };
  const access = { risk: 'none' as 'none' | 'unrestricted' };
  const hub = testHub();
  closers.push(() => hub.stop());
  hub.hub.register(
    pullRequestToolset({
      hosting: hosting.service,
      git: git.service,
      sessions: {
        thread: ({ id }) => (id === thread.id ? thread : null),
        controls: async (): Promise<readonly SessionControl[]> => [
          {
            id: 'access',
            role: 'access',
            label: 'Mode',
            options: [
              {
                id: 'ask',
                label: 'ask',
                hint: null,
                risk: access.risk,
                group: null,
                unavailable: null,
              },
            ],
            value: 'ask',
            defaultValue: 'ask',
            applies: 'now',
          },
        ],
      },
      language: () => 'en',
    }),
  );
  const answer = { decision: 'allow' as ApprovalDecision, asked: [] as ApprovalRequest[] };
  await hub.hub.grant({
    sessionKey: `ship:${thread.id}`,
    toolsets: [PULL_REQUEST_TOOLSET],
    label: thread.title,
    threadId: thread.id,
    requestApproval: async (request) => {
      answer.asked.push(request);
      return answer.decision;
    },
  });
  const call = async (tool: string, input: unknown) => {
    const result = await hub.hub.call(`ship:${thread.id}`, PULL_REQUEST_TOOLSET, tool, input);
    return {
      text: result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'),
      isError: result.isError === true,
    };
  };
  return { box, root, bare, name, git, hosting, hub, thread, answer, access, call };
}

function commitOnBranch(w: World, branch = 'retries'): void {
  w.box.git(w.root, 'switch', '--quiet', '-c', branch);
  w.box.write(w.root, 'src/retry.ts', 'export const retries = 3;\n');
  w.box.git(w.root, 'add', '--all');
  w.box.git(w.root, 'commit', '--quiet', '-m', 'Add retries');
}

describe('pull request tools', { timeout: 60_000 }, () => {
  it('opens a pull request for the branch after asking, links it, and reads it back', async () => {
    const w = await world();
    expect((await w.call('read', {})).text).toContain('No pull request is linked');

    commitOnBranch(w);
    const opened = await w.call('open', { title: 'Add retries', body: 'Three attempts.' });
    expect(opened.isError).toBe(false);
    expect(opened.text).toContain('Opened pull request #1: Add retries');
    expect(w.answer.asked).toMatchObject([
      {
        title: 'Open a pull request for retries?',
        origin: `https://github.com/acme/${w.name}`,
      },
    ]);
    // The branch was pushed on the way.
    expect(w.box.git(w.bare, 'rev-parse', 'refs/heads/retries')).toBe(
      w.box.git(w.root, 'rev-parse', 'HEAD'),
    );
    expect(w.hosting.service.links(w.thread.id)).toMatchObject([{ number: 1, state: 'watching' }]);

    const sha = w.box.git(w.root, 'rev-parse', 'HEAD');
    fake.addCheckRun('acme', w.name, sha, {
      name: 'unit tests',
      conclusion: 'failure',
      summary: 'expected 1 to be 2',
    });
    const comment = fake.addReviewComment(
      'acme',
      w.name,
      1,
      'sam',
      'Why three?',
      'src/retry.ts',
      1,
    );
    const read = await w.call('read', {});
    expect(read.text).toContain('Pull request #1: Add retries');
    expect(read.text).toContain('Checks: 0 passed, 1 failed, 0 pending');
    expect(read.text).toContain('- failed: unit tests');
    expect(read.text).toContain('expected 1 to be 2');
    expect(read.text).toContain(`[${comment}] src/retry.ts:1 sam: Why three?`);

    // A second call returns the open one instead of opening another.
    const again = await w.call('open', { title: 'Other', body: '' });
    expect(again.text).toContain('already has an open pull request: #1');
    expect(fake.pulls('acme', w.name)).toHaveLength(1);
  });

  it('does nothing on the remote when the person declines', async () => {
    const w = await world();
    commitOnBranch(w);
    w.answer.decision = 'deny';
    const refused = await w.call('open', { title: 'Add retries', body: '' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('declined');
    expect(fake.pulls('acme', w.name)).toHaveLength(0);
    expect(() => w.box.git(w.bare, 'rev-parse', '--verify', 'refs/heads/retries')).toThrow();
    expect(w.hub.activity.at(-1)).toMatchObject({ tool: 'open', outcome: 'denied' });
  });

  it('asks once when allowed for the thread, and never in a mode that no longer asks', async () => {
    const w = await world();
    commitOnBranch(w);
    w.answer.decision = 'allowForSite';
    await w.call('open', { title: 'Add retries', body: '' });
    const comment = fake.addReviewComment('acme', w.name, 1, 'sam', 'Why?', 'src/retry.ts', 1);
    const replied = await w.call('reply', { comment_id: comment, body: 'Because of the proxy.' });
    expect(replied.isError).toBe(false);
    expect(w.answer.asked).toHaveLength(1);
    const detail = await w.hosting.service.pullRequest(
      { host: 'github', owner: 'acme', name: w.name },
      1,
    );
    expect(detail.threads[0]?.comments.map((item) => item.body)).toEqual([
      'Why?',
      'Because of the proxy.',
    ]);

    const other = await world();
    commitOnBranch(other);
    other.access.risk = 'unrestricted';
    other.answer.decision = 'deny';
    const opened = await other.call('open', { title: 'Add retries', body: '' });
    expect(opened.isError).toBe(false);
    expect(other.answer.asked).toEqual([]);
  });

  it('says what to do instead of failing blindly', async () => {
    const w = await world();
    // On the default branch.
    const onMain = await w.call('open', { title: 'x', body: '' });
    expect(onMain.isError).toBe(true);
    expect(onMain.text).toContain('a branch other than the default one');
    // Uncommitted work.
    w.box.git(w.root, 'switch', '--quiet', '-c', 'topic');
    w.box.write(w.root, 'notes.txt', 'draft\n');
    const dirty = await w.call('open', { title: 'x', body: '' });
    expect(dirty.isError).toBe(true);
    expect(dirty.text).toContain('uncommitted');
    expect(dirty.text).not.toContain('install');
    // Its copy has none of the project's packages: a hook that needs them would refuse that commit.
    w.box.write(w.root, 'package.json', '{"devDependencies":{"typescript":"5.0.0"}}\n');
    w.box.write(w.root, 'yarn.lock', '\n');
    const lacking = await w.call('open', { title: 'x', body: '' });
    expect(lacking.text).toContain('dependencies are not installed');
    expect(lacking.text).toContain(`\`yarn install\` in ${w.root}`);
    // The same for a push its hook refused.
    w.box.git(w.root, 'add', '--all');
    w.box.git(w.root, 'commit', '--quiet', '-m', 'Work');
    writeFileSync(
      join(w.root, '.git', 'hooks', 'pre-push'),
      '#!/bin/sh\necho "tsc is not recognized" >&2\nexit 1\n',
    );
    const refused = await w.call('open', { title: 'x', body: '' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('A git hook stopped the push');
    expect(refused.text).toContain('`yarn install`');
    mkdirSync(join(w.root, 'node_modules'));
    const own = await w.call('open', { title: 'x', body: '' });
    expect(own.text).toContain('tsc is not recognized');
    expect(own.text).not.toContain('yarn install');

    const off = await world({ connect: false });
    commitOnBranch(off);
    const notConnected = await off.call('open', { title: 'x', body: '' });
    expect(notConnected.isError).toBe(true);
    expect(notConnected.text).toContain('GitHub is not connected');
    expect(off.answer.asked).toEqual([]);
  });
});

describe('from an open pull request back to the thread', { timeout: 60_000 }, () => {
  it('ships a dirty branch in one go, then brings failing checks and the merge to the thread', async () => {
    const w = await world();
    const { service } = w.git;
    w.box.git(w.root, 'switch', '--quiet', '-c', 'retries');
    w.box.write(w.root, 'src/retry.ts', 'export const retries = 3;\n');

    const db = openDatabase(':memory:');
    runMigrations(db, [{ domain: 'ship', migrations: shipMigrations }], silent);
    closers.push(() => db.close());
    const notes: Notice[] = [];
    const acted: WatchAction[] = [];
    const cleaned: string[] = [];
    const watch = new ShipWatch({
      db,
      log: silent,
      emit: (event, payload) => {
        if (event === 'acted') acted.push(payload as WatchAction);
      },
      settings: {
        watch: () => 'notify',
        maxWakes: () => 3,
        archiveOnMerge: () => false,
        language: () => 'en',
      },
      sessions: {
        thread: ({ id }) => (id === w.thread.id ? w.thread : null),
        send: async () => undefined,
        note: (_threadId, notice) => {
          notes.push(notice);
          return 'n';
        },
        updateThread: async () => undefined,
      },
      hosting: w.hosting.service,
      git: () => ({
        inspect: (folder) => service.inspect(folder),
      }),
      leaveWorktree: async (threadId) => {
        cleaned.push(threadId);
        return false;
      },
    });
    closers.push(() => watch.stop());
    closers.push(
      w.hosting.service.subscribe((event) => {
        if (event.type === 'watch') watch.onNotice(event.payload);
      }),
    );

    // One step: commit, push, open. The thread is linked by the git domain.
    const plan = await service.nextStep(w.root);
    expect(plan).toMatchObject({ action: 'commitPushOpen', newBranch: false });
    const result = await service.ship(w.root, plan, {
      operationId: 'op-1',
      threadId: w.thread.id,
      newBranch: null,
      branchName: null,
      commitMessage: null,
      pullRequest: null,
      draft: null,
      paths: null,
    });
    expect(result.ok).toBe(true);
    expect(result.steps.map((step) => `${step.phase}:${step.state}`)).toEqual([
      'naming:done',
      'committing:done',
      'pushing:done',
      'opening:done',
    ]);
    expect(result.pullRequest).toMatchObject({ number: 1, state: 'open', headBranch: 'retries' });
    expect(w.hosting.service.links(w.thread.id)).toMatchObject([{ number: 1 }]);

    // The first look only records the state; a check that fails afterwards is news.
    await expect
      .poll(() => w.hosting.events.some((item) => item.event === 'pullRequestChanged'), {
        timeout: 5000,
      })
      .toBe(true);
    const sha = w.box.git(w.root, 'rev-parse', 'HEAD');
    fake.addCheckRun('acme', w.name, sha, { name: 'build', conclusion: 'failure' });
    await expect
      .poll(() => notes.map((note) => note.code), { timeout: 5000 })
      .toContain('pullRequest.checksFailed');
    expect(notes[0]?.text).toBe('Checks failed on pull request #1: build');

    fake.updatePull('acme', w.name, 1, {
      state: 'closed',
      merged: true,
      merged_at: new Date().toISOString(),
    });
    await expect
      .poll(() => notes.map((note) => note.code), { timeout: 5000 })
      .toContain('pullRequest.merged');
    expect(cleaned).toEqual([w.thread.id]);
    expect(acted.map((action) => action.kind)).toEqual(['checksFailed', 'merged']);
    expect(await service.nextStep(w.root)).toMatchObject({ action: 'nothing', reason: 'merged' });
  });
});
