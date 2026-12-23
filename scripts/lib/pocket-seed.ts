/**
 * What the phone's page finds on the computer of `pnpm pocket:dev`: a few projects with something
 * in each state (it asks, it works, it is done, it changed files), two agents and a shell. All of
 * it in the scratch folder, by the scripted tool.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Contract } from '../../src/shared/contract.ts';
import type { RpcClient } from '../../src/shared/rpc/client.ts';

const TOOL = 'demo';

function repository(folder: string): void {
  mkdirSync(join(folder, 'src'), { recursive: true });
  writeFileSync(join(folder, 'src/total.ts'), 'export const total = (lines) => 0;\n');
  writeFileSync(join(folder, 'README.md'), '# A project\n');
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: folder, windowsHide: true, stdio: 'ignore' });
  };
  git('init', '-b', 'main');
  git('config', 'user.name', 'Ada');
  git('config', 'user.email', 'ada@example.test');
  git('add', '.');
  git('commit', '-m', 'Start');
}

const THREADS: readonly (readonly [project: number, message: string])[] = [
  [0, 'Why are the cart totals off by a cent?'],
  [0, 'Look around first: tools'],
  [0, 'Round the total once\nwrite src/total.ts 14 lines\nsay It is rounded once now, at the end.'],
  [1, 'I want to approve each command'],
  [1, 'Ask me a question before you write the export'],
  [2, 'Explain the nightly run, slow and whole'],
  [2, 'Draw the sales as pictures'],
];

export async function seed(client: RpcClient<Contract>, dataDir: string): Promise<void> {
  // A folder kept from another time has it all already.
  if ((await client.call('projects.list')).length > 0) return;
  const projects: string[] = [];
  for (const name of ['storefront', 'billing-api', 'data-pipeline']) {
    const folder = join(dataDir, 'projects', name);
    repository(folder);
    projects.push((await client.call('projects.add', { path: folder, name })).id);
  }
  for (const [project, message] of THREADS) {
    await client.call('code.startThread', {
      projectId: projects[project] ?? null,
      workspace: 'worktree',
      baseRef: null,
      providerId: TOOL,
      controls: {},
      firstMessage: message,
      attachments: [],
    });
  }
  const agent = async (name: string, role: string, asks: string): Promise<void> => {
    const made = await client.call('agents.create', {
      name,
      role,
      color: null,
      faceSeed: null,
      instructions: '',
      providerId: TOOL,
      controls: {},
      browserMode: null,
      tools: null,
      folders: [],
    });
    await client.call('agents.send', {
      agentId: made.id,
      threadId: null,
      text: asks,
      whenBusy: 'auto',
    });
  };
  await agent('Nora', 'Mail', 'I want to approve what goes out');
  await agent('Otto', 'Research', 'Read about clay mugs');
  await client.call('desk.open', {
    projectId: projects[0] ?? '',
    tool: null,
    command: 'git log --stat',
    cols: 100,
    rows: 30,
  });
}
