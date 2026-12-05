import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeGitHub } from './testing/fake-github';
import { type HostingHarness, hostingService } from './testing/harness';

const TOKEN = 'test-token-not-real-1';
const repo = { host: 'github', owner: 'acme', name: 'widgets' } as const;
const SHA = 'f'.repeat(40);

let fake: FakeGitHub;
let dir: string;
let harness: HostingHarness;

beforeEach(async () => {
  fake = await FakeGitHub.start();
  fake.addToken(TOKEN, 'pat');
  fake.addRepo('acme', 'widgets');
  dir = mkdtempSync(join(tmpdir(), 'complot-hosting-'));
  harness = hostingService(dir, fake.url);
  await harness.service.connect('token', TOKEN);
});

afterEach(async () => {
  harness.close();
  await fake.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('updating a pull request branch', { timeout: 20_000 }, () => {
  it('brings the base in when the branch is only behind', async () => {
    const pull = fake.addPull('acme', 'widgets', 'feature', SHA, { mergeable_state: 'behind' });
    expect((await harness.service.pullRequest(repo, pull.number)).mergeableState).toBe('behind');
    await harness.service.updateBranch(repo, pull.number, SHA);
    expect((await harness.service.pullRequest(repo, pull.number)).mergeableState).toBe('clean');
    expect(
      fake.requests.some(
        (request) => request.method === 'PUT' && request.path.endsWith('/update-branch'),
      ),
    ).toBe(true);
  });

  it('is refused when the branch conflicts with the base, and says so', async () => {
    const pull = fake.addPull('acme', 'widgets', 'feature', SHA, {
      mergeable: false,
      mergeable_state: 'dirty',
    });
    await expect(harness.service.updateBranch(repo, pull.number, SHA)).rejects.toMatchObject({
      code: 'hosting.rejected',
    });
  });

  it('is refused when the head moved since the person looked', async () => {
    const pull = fake.addPull('acme', 'widgets', 'feature', SHA, { mergeable_state: 'behind' });
    await expect(
      harness.service.updateBranch(repo, pull.number, 'e'.repeat(40)),
    ).rejects.toMatchObject({ code: 'hosting.rejected' });
  });
});
