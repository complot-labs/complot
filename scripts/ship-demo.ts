/**
 * Walks a throwaway repository from a change to a pushed branch with an open
 * pull request, printing each phase. Everything is local: the remote is a
 * bare repository in a temp folder and the hosting service is the fake API
 * server the tests use. Git runs with a config file of its own.
 *
 *   node scripts/ship-demo.ts [--keep]
 */
import './lib/ts-hooks.ts';

const keep = process.argv.includes('--keep');
const { sandbox, gitService } = await import('../src/host/git/testing/sandbox.ts');
const { FakeGitHub } = await import('../src/host/hosting/testing/fake-github.ts');
const { hostingService } = await import('../src/host/hosting/testing/harness.ts');

const TOKEN = 'demo-token-not-real';
const fake = await FakeGitHub.start();
fake.addToken(TOKEN, 'demo');
process.env.COMPLOT_TEST_GITHUB_API = fake.url;

const box = sandbox();
const say = (text: string) => process.stdout.write(`${text}\n`);
const cleanups: (() => void | Promise<void>)[] = [];

try {
  const bare = box.bare('acme', 'demo');
  fake.addRepo('acme', 'demo', { bare });
  const root = box.repo('demo');
  box.git(root, 'remote', 'add', 'origin', bare);
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  say(`repository   ${root}`);
  say(`remote       ${bare} (as acme/demo on ${fake.url})`);

  let inspect: ((folder: string) => Promise<import('../src/shared/git.ts').RepoInfo>) | null = null;
  const hosting = hostingService(box.dir, fake.url, {
    inspect: (folder) => {
      if (inspect === null) throw new Error('not ready');
      return inspect(folder);
    },
  });
  cleanups.push(hosting.close);
  const account = await hosting.service.connect('token', TOKEN);
  say(`connected    as ${account.login} (scopes: ${account.scopes?.join(', ')})`);

  const git = gitService(box, { hosting: () => hosting.service.forGit });
  cleanups.push(git.close);
  inspect = (folder) => git.service.inspect(folder);

  box.write(root, 'README.md', '# Demo\n\nNow with a real explanation.\n');
  box.write(root, 'src/greet.ts', "export const greet = (name: string) => 'Hello, ' + name;\n");
  say('changed      README.md, src/greet.ts (on main)');

  const started = performance.now();
  const plan = await git.service.nextStep(root);
  say(`next step    ${plan.action} (${plan.reason})${plan.newBranch ? ', on a new branch' : ''}`);

  const seen = git.events.length;
  const times = new Map<object, number>();
  const push = git.events.push.bind(git.events);
  git.events.push = (...items) => {
    for (const item of items) times.set(item, performance.now());
    return push(...items);
  };
  const result = await git.service.ship(root, plan, {
    operationId: 'demo',
    threadId: 'demo-thread',
    newBranch: null,
    branchName: null,
    commitMessage: null,
    pullRequest: null,
    draft: null,
    paths: null,
  });
  for (const item of git.events.slice(seen)) {
    if (item.event !== 'shipProgress') continue;
    const { phase, state, detail } = item.payload as {
      phase: string;
      state: string;
      detail: string | null;
    };
    const at = Math.round((times.get(item) ?? started) - started);
    say(
      `  ${String(at).padStart(5)} ms  ${phase.padEnd(10)} ${state}${detail ? `  ${detail}` : ''}`,
    );
  }
  say(
    `result       ${result.ok ? 'ok' : `failed: ${result.error?.code}`} in ${Math.round(performance.now() - started)} ms`,
  );
  say(
    `branch       ${result.branch} -> ${box.git(bare, 'rev-parse', '--short', `refs/heads/${result.branch}`)} on the remote`,
  );
  say(`commit       ${result.commit?.sha.slice(0, 7)} ${result.commit?.subject}`);
  say(
    `pull request #${result.pullRequest?.number} ${result.pullRequest?.title} (${result.pullRequest?.state})`,
  );
  say(
    `linked       ${hosting.service
      .links('demo-thread')
      .map((link) => `#${link.number} ${link.state}`)
      .join(', ')}`,
  );
  say(`next step    ${result.next.action} (${result.next.reason})`);
  if (!result.ok) process.exitCode = 1;
} finally {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await fake.close();
  if (keep) say(`kept         ${box.dir}`);
  else box.cleanup();
}
