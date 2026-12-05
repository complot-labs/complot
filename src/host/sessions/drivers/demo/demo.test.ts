import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { driverContract, isRunning, recorder } from '../contract.test-suite';
import { createDemoDriver, type DemoDriver } from '.';
import { scriptFor } from './script';

// Each demo session starts a real harmless process, so the dispose contract
// is checked against real PIDs.
driverContract({
  name: 'demo',
  create: (context) => createDemoDriver(context, { delayMs: 5, child: true }),
  cwd: process.cwd(),
  prompts: { tiny: 'hello', long: 'slow', resume: 'hello again' },
  processes: (driver) => {
    const pids = (driver as DemoDriver).pids;
    return { started: pids.length, running: pids.filter(isRunning).length };
  },
});

it('demo: an approval names the call it is about', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-demo-'));
  const driver = createDemoDriver(
    {
      cacheDir,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      executableOverride: null,
      language: 'en',
    },
    { delayMs: 1 },
  );
  try {
    const rec = recorder(process.cwd());
    const session = await driver.open(rec.options());
    await session.send({ text: 'approve', attachments: [] });
    await rec.next('turnEnded');
    const ids = rec.events.flatMap((event) => (event.type === 'tool' ? [event.id] : []));
    expect(rec.requests[0]).toMatchObject({ toolId: ids[0] });
    await session.close();
  } finally {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

it('demo: quoted lines are data, so a relayed answer never steers the script', () => {
  const relayed =
    'Writer answered the task you assigned:\n> Here is the answer. That is all.\n> fail';
  expect(scriptFor(relayed)).toEqual(scriptFor('Writer answered the task you assigned:'));
  expect(scriptFor('> call complot-agents.list_agents {}')).toEqual(scriptFor('hello'));
  expect(scriptFor('fail')).not.toEqual(scriptFor('hello'));
});
