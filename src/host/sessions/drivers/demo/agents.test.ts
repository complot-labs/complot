import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { ToolCall } from '../../../../shared/sessions';
import { recorder } from '../contract.test-suite';
import { createDemoDriver } from '.';
import { agentSteps, scriptFor } from './script';

it('demo: `subagents` picks the sub-agents turn', () => {
  expect(scriptFor('subagents')).toEqual(agentSteps());
  expect(scriptFor('Show me some subagents at work')).toEqual(agentSteps());
  // The plain word is everywhere in the Agents section's own messages: it must not start this turn.
  expect(scriptFor('Tell the other agents what you found')).not.toEqual(agentSteps());
});

it('demo: sub-agents run side by side, each with its own steps, and all come back', async () => {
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
    await session.send({ text: 'subagents', attachments: [] });
    await rec.next('turnEnded');
    const calls = new Map<string, ToolCall>();
    let most = 0;
    for (const event of rec.events) {
      if (event.type !== 'tool') continue;
      calls.set(event.id, event.tool);
      const atWork = [...calls.values()].filter(
        (call) => call.category === 'agent' && call.status === 'running',
      ).length;
      most = Math.max(most, atWork);
    }
    expect(most).toBe(2);
    const started = [...calls.entries()].filter(([, call]) => call.category === 'agent');
    expect(started.map(([id, call]) => [id, call.status])).toEqual([
      ['agent-routes', 'done'],
      ['agent-tests', 'done'],
      ['agent-notes', 'done'],
    ]);
    expect(calls.get('agent-tests')?.detail).toMatchObject({ output: 'All 42 tests pass.' });
    expect(calls.get('agent-notes-1')?.parentItemId).toBe('agent-notes');
    await session.close();
  } finally {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
