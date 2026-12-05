/**
 * Walks the agents engine with the demo tool, in process, printing each flow:
 * an agent remembers a fact in one conversation and knows it in the next; a
 * routine on a ten-minute interval fires twice (on a test clock, nothing
 * waits) and records both runs; one agent asks another and gets the reply;
 * a question outlives the call that asked it. Then measures what idle agents
 * cost. Everything lives in a folder under `.tmp` that is removed at the end.
 *
 *   node --expose-gc scripts/agent-demo.ts [--keep]
 */
import './lib/ts-hooks.ts';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const keep = process.argv.includes('--keep');
const { FakeClock, makeCore, until } = await import('../src/host/agents/testing.ts');

const say = (text: string) => process.stdout.write(`${text}\n`);
const dir = join(process.cwd(), '.tmp', `agent-demo-${Date.now()}`);
mkdirSync(dir, { recursive: true });
const clock = new FakeClock(Date.parse('2026-01-05T09:00:00Z'));
const test = await makeCore({ clock, dir, waitMs: 1500 });
const { core, items } = test;

type AnyItem = ReturnType<typeof items>[number];
const lastText = (threadId: string) =>
  items(threadId)
    .filter((item: AnyItem) => item.kind === 'text')
    .map((item: AnyItem) => (item as { text: string }).text)
    .at(-1) ?? '';
const draft = (name: string, role: string) => ({
  name,
  role,
  color: null,
  faceSeed: null,
  instructions: 'Be brief.',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
});

try {
  say('1. Memory across conversations');
  const planner = await core.create(draft('Planner', 'keeps the week in order'));
  say(
    `   created ${planner.name}: access "${planner.controls.access}", browser "${planner.browserMode}"`,
  );
  await test.say(planner.id, 'call complot-memory.remember {"text":"The deploy word is kiwi."}');
  const first = core.require(planner.id).mainThreadId as string;
  say(`   conversation 1 -> ${lastText(first)}`);
  await core.newConversation(planner.id, null, true);
  await test.say(planner.id, 'whoami');
  const second = core.require(planner.id).mainThreadId as string;
  const remembered = lastText(second)
    .split('\n')
    .find((line: string) => line.includes('kiwi'));
  say(`   conversation 2, its instructions say: ${remembered?.trim()}`);
  await test.say(planner.id, 'call complot-memory.recall {"query":"deploy"}');
  say(`   conversation 2 -> ${lastText(second)}`);

  say('\n2. A routine every 10 minutes (test clock)');
  const routine = core.createRoutine({
    agentId: planner.id,
    name: 'Check in',
    instruction: 'Say hello.',
    schedule: { kind: 'interval', every: 10, unit: 'minutes', from: null, to: null, days: null },
    timeZone: 'UTC',
    target: 'own',
  });
  say(`   ${routine.name}: ${core.describe(routine)}; runs only while the app runs`);
  for (let index = 1; index <= 2; index++) {
    await clock.advance(10 * 60_000);
    await until(
      () =>
        core.routines.runs(routine.id, 10).filter((run) => run.outcome === 'completed').length ===
        index,
    );
  }
  for (const run of core.routines.runs(routine.id, 10).reverse()) {
    say(
      `   run due ${new Date(run.scheduledFor).toISOString()}: ${run.outcome}, turn ${run.turnId?.slice(0, 8)}`,
    );
  }
  const status = core.schedulerStatus();
  say(
    `   next run ${status.nextRun === null ? 'none' : new Date(status.nextRun.at).toISOString()}`,
  );

  say('\n3. One agent asks another');
  const helper = await core.create(draft('Helper', 'looks things up'));
  await test.say(
    planner.id,
    'call complot-agents.send_message {"to":"Helper","text":"Say hello."}',
  );
  say(`   Planner <- ${lastText(second).replace(/\n+/g, ' / ')}`);
  const [message] = core.messages.list(planner.id, 1);
  say(
    `   message: depth ${message?.depth}, ${message?.state}; delivered to Helper's main conversation`,
  );
  void helper;

  say('\n4. A question that outlives its call');
  await test.say(
    planner.id,
    'call complot-person.ask {"question":"Which color?","options":["Blue","Gray"]}',
  );
  say(`   ${lastText(second)}`);
  await until(() => core.questions.list(planner.id)[0]?.state === 'open');
  const [question] = core.questions.list(planner.id);
  say(`   question is ${question?.state}; the agent is ${core.status.get(planner.id)?.state}`);
  const delivered = test.nextTurn(second);
  core.questions.answer(question?.id as string, 'Blue');
  await delivered;
  const user = items(second)
    .filter((item: AnyItem) => item.kind === 'user')
    .at(-1) as { text: string; origin: unknown };
  say(`   next message, from ${JSON.stringify(user.origin)}: ${user.text}`);

  say('\n5. What idle agents cost');
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
  const before = process.memoryUsage().heapUsed;
  const count = 50;
  for (let index = 0; index < count; index++) {
    await core.create(draft(`Idle ${index}`, 'waits'));
  }
  gc?.();
  const after = process.memoryUsage().heapUsed;
  const row = test.harness.db
    .prepare(
      'SELECT AVG(length(id) + length(name) + length(role) + length(instructions) + length(controls) + length(tools) + length(workspace) + length(folders) + 60) AS bytes FROM agents_agents',
    )
    .get() as { bytes: number };
  say(
    `   ${count} idle agents: heap ${((after - before) / count / 1024).toFixed(1)} KB each (the test harness also keeps every event)${gc === undefined ? ' (run with --expose-gc for a clean number)' : ''}; stored: one row of about ${Math.round(row.bytes)} bytes`,
  );
  say('   an idle agent holds no process, no timer and no tool grant: only its rows');
} catch (error) {
  say(`failed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
} finally {
  await test.dispose();
  if (!keep) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
