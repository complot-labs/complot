/**
 * Puts the app's own reading in front of what the tools' real sign-ins printed: each recorded
 * shape (`scripts/lib/signin-shapes.json`, from `scripts/signin-real.ts`) is printed again, with
 * its timing, by the stand-in sign-in program, and read by the app's runner and parser
 * (`src/host/accounts/runner.ts`, `parse.ts`) exactly as a sign-in is read in the app. Prints,
 * per tool, each view the app would show: the page Open page would open, a code, the question
 * with its choices or field. Nothing real is started.
 *
 *   node scripts/signin-replay.ts [claude codex grok cursor antigravity]
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '..');
const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  root,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const runner = (await vite.ssrLoadModule(
  join(root, 'src/host/accounts/runner.ts'),
)) as typeof import('../src/host/accounts/runner.ts');
await vite.close();

const STAND_IN = join(root, 'scripts', 'lib', 'standin-signin.mjs');
const tools = process.argv.slice(2);
for (const tool of tools.length > 0
  ? tools
  : ['claude', 'codex', 'grok', 'cursor', 'antigravity']) {
  const dir = mkdtempSync(join(tmpdir(), 'complot-replay-'));
  const views: unknown[] = [];
  const run = runner.startSignIn(
    { file: process.execPath, args: [STAND_IN, tool, dir] },
    {
      env: { ...process.env } as Record<string, string>,
      limitMs: 30_000,
      onView: (view) => views.push(view),
    },
  );
  // The longest recorded shape ends within a second; the app reads a question after 0.7 s.
  await new Promise((done) => setTimeout(done, 2_000));
  await run.stop();
  rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`## ${tool}\n`);
  for (const view of views) process.stdout.write(`${JSON.stringify(view)}\n`);
}
