/**
 * Times the git domain's hot paths on a generated mid-size repository
 * (default 5,000 files in 250 folders, ~40 MB, 30 commits) with a realistic
 * set of uncommitted changes. Runs in a temp folder with its own git config.
 *
 *   node scripts/git-bench.ts [--files 5000] [--commits 30] [--runs 7] [--keep]
 */
import { parseArgs } from 'node:util';
import './lib/ts-hooks.ts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    files: { type: 'string', default: '5000' },
    commits: { type: 'string', default: '30' },
    runs: { type: 'string', default: '7' },
    keep: { type: 'boolean', default: false },
  },
});
const fileCount = Number(values.files);
const runs = Number(values.runs);
const commits = Number(values.commits);
const { sandbox, gitService } = await import('../src/host/git/testing/sandbox.ts');

const box = sandbox();
const say = (text: string) => process.stdout.write(`${text}\n`);
const test = gitService(box);

function line(i: number, j: number): string {
  return `export const value_${i}_${j} = ${(i * 7919 + j * 104729) % 1000003}; // generated line of text\n`;
}

try {
  const root = box.repo('bench', { commit: false });
  const started = performance.now();
  // ~8 KB per file.
  for (let i = 0; i < fileCount; i++) {
    box.write(
      root,
      `pkg${i % 250}/src/module_${i}.ts`,
      Array.from({ length: 100 }, (_, j) => line(i, j)).join(''),
    );
  }
  box.git(root, 'add', '--all');
  box.git(root, 'commit', '--quiet', '-m', 'Generated');
  // History: small commits on top.
  for (let c = 0; c < commits; c++) {
    box.write(root, `history/log_${c % 30}.txt`, `commit ${c}\n`);
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', `Change ${c}`);
  }
  box.git(root, 'gc', '--quiet');
  // The working state an agent leaves: 60 edited files, 25 new ones, 5 deleted.
  for (let i = 0; i < 60; i++) {
    box.write(
      root,
      `pkg${i % 250}/src/module_${i}.ts`,
      `${line(i, 999)}${Array.from({ length: 100 }, (_, j) => line(i, j)).join('')}`,
    );
  }
  for (let i = 0; i < 25; i++) box.write(root, `new/file_${i}.ts`, line(i, 1).repeat(40));
  for (let i = 0; i < 5; i++)
    box.git(root, 'rm', '--quiet', `pkg${(i + 100) % 250}/src/module_${i + 100}.ts`);
  say(
    `repository   ${fileCount} files, ${commits + 1} commits, generated in ${Math.round(performance.now() - started)} ms`,
  );

  const { service } = test;
  await service.installation();
  // What one git start costs on this machine: every number below is a few of these.
  const spawns: number[] = [];
  for (let i = 0; i < 5; i++) {
    const at = performance.now();
    box.git(root, '--version');
    spawns.push(performance.now() - at);
  }
  spawns.sort((a, b) => a - b);
  say(`one git start median ${Math.round(spawns[2] ?? 0)} ms`);

  async function time(label: string, work: () => Promise<unknown>): Promise<void> {
    const samples: number[] = [];
    const first = performance.now();
    await work();
    const cold = performance.now() - first;
    for (let i = 0; i < runs; i++) {
      const at = performance.now();
      await work();
      samples.push(performance.now() - at);
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)] ?? 0;
    const worst = samples.at(-1) ?? 0;
    say(
      `${label.padEnd(28)} first ${String(Math.round(cold)).padStart(5)} ms   median ${String(Math.round(median)).padStart(5)} ms   worst ${String(Math.round(worst)).padStart(5)} ms`,
    );
  }

  const status = await service.status(root);
  say(
    `changes      ${status.totals.files} files, +${status.totals.added} -${status.totals.removed}`,
  );
  await time('status', () => service.status(root));
  await time('snapshot', () => service.snapshot(root, 'bench'));
  await time('diff summary (uncommitted)', () => service.diff(root, { kind: 'uncommitted' }));
  await time('next step (no remote)', () => service.nextStep(root));
  const snapshot = await service.snapshot(root, 'bench');
  await time('diff against a snapshot', () =>
    service.diff(root, { kind: 'snapshots', from: snapshot.id, to: null }),
  );
  say(`snapshot     partial: ${snapshot.partial}, its own timing ${snapshot.ms} ms`);
} finally {
  test.close();
  if (values.keep) say(`kept         ${box.dir}`);
  else box.cleanup();
}
