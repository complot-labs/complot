/**
 * What connected apps cost an agent, in process, with the demo tool and local
 * stand-ins of services' own servers (every key invented, 127.0.0.1 only):
 * twenty apps connected with a key, all switched on for one agent, three for
 * another, none for a third. For each: what starting a conversation's
 * session costs (the agents domain's contribution, which offers the apps
 * through the tool hub), how many tools the coding tool is offered and how
 * many bytes their definitions take, and what a turn costs (one that calls
 * nothing, one that calls an app's tool). Prints the machine's load beside
 * the timings. Everything lives under `.tmp` and is removed at the end.
 *
 *   node scripts/apps-measure.ts [--tools 12] [--runs 7] [--out file.json]
 */
import './lib/ts-hooks.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT } from './lib/app.ts';
import { machineSample } from './lib/measure.ts';
import { type KeyStandIn, startKeyStandIn } from './lib/standin-key.ts';

const { values } = parseArgs({
  options: {
    tools: { type: 'string', default: '12' },
    runs: { type: 'string', default: '7' },
    out: { type: 'string' },
  },
});
const TOOLS = Number(values.tools);
const RUNS = Number(values.runs);
const say = (text: string) => process.stdout.write(`${text}\n`);

const { makeCore } = await import('../src/host/agents/testing.ts');
const { connectWithKey } = await import('../src/host/agents/app-keys.ts');
const { APP_CATALOG } = await import('../src/shared/app-catalog.ts');

const KEY = 'invented-measure-key';
const keyed = APP_CATALOG.filter((entry) => entry.key !== undefined);
// One stand-in per way a key travels, each offering TOOLS read-only tools.
const servers = new Map<string, KeyStandIn>();
async function serverFor(header: string, prefix: string): Promise<KeyStandIn> {
  const id = `${header}|${prefix}`;
  let server = servers.get(id);
  if (server === undefined) {
    server = await startKeyStandIn({ key: KEY, header, prefix, tools: TOOLS });
    servers.set(id, server);
  }
  return server;
}

const median = (xs: number[]): number => {
  const sorted = [...xs].sort((a, b) => a - b);
  return Math.round((sorted[Math.floor(sorted.length / 2)] ?? 0) * 10) / 10;
};

/** Asks a tool server (the hub, for one session) for its tools, as a coding tool would. */
async function listTools(url: string, headers: Readonly<Record<string, string>>) {
  const post = async (body: object, session: string | null) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(session === null ? {} : { 'mcp-session-id': session }),
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    const json = text.startsWith('{')
      ? text
      : (text
          .split('\n')
          .find((line) => line.startsWith('data:'))
          ?.slice(5) ?? '{}');
    return { session: response.headers.get('mcp-session-id'), reply: JSON.parse(json) };
  };
  const init = await post(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'measure', version: '1' },
      },
    },
    null,
  );
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, init.session);
  const listed = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, init.session);
  const tools = (listed.reply?.result?.tools ?? []) as unknown[];
  return { count: tools.length, bytes: Buffer.byteLength(JSON.stringify(tools)) };
}

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const dir = mkdtempSync(join(ROOT, '.tmp', 'apps-measure-'));
const test = await makeCore({ dir });
const { core, say: send, sessions } = test;
const load = machineSample();
const started = Date.now();
try {
  const draft = (name: string) => ({
    name,
    role: '',
    color: null,
    faceSeed: null,
    instructions: '',
    providerId: 'demo',
    controls: {},
    browserMode: null,
    tools: null,
    folders: [],
  });
  const all = await core.create(draft('All twenty'));
  const few = await core.create(draft('Three'));
  const none = await core.create(draft('None'));

  // Twenty apps: every listed service that takes a key, then any servers by address.
  const connectMs: number[] = [];
  const apps: string[] = [];
  const targets = [
    ...keyed.map((entry) => ({ entry, name: entry.name })),
    ...Array.from({ length: Math.max(0, 20 - keyed.length) }, (_, i) => ({
      entry: null,
      name: `Team tools ${i + 1}`,
    })),
  ].slice(0, 20);
  for (const target of targets) {
    const header = target.entry?.key?.header ?? 'authorization';
    const prefix = target.entry?.key?.prefix ?? 'Bearer ';
    const server = await serverFor(header, prefix);
    const t0 = performance.now();
    const result = await connectWithKey(
      { apps: core.apps, accounts: core.accounts, now: Date.now, address: () => server.url },
      target.entry === null ? { name: target.name, url: server.url } : { service: target.entry.id },
      KEY,
      AbortSignal.timeout(10_000),
    );
    connectMs.push(performance.now() - t0);
    if (result.app === null) throw new Error(`${target.name}: ${result.failed}`);
    apps.push(result.app.id);
  }
  for (const id of apps) core.apps.grant(id, { kind: 'agent', agentId: all.id }, true, Date.now());
  for (const id of apps.slice(0, 3)) {
    core.apps.grant(id, { kind: 'agent', agentId: few.id }, true, Date.now());
  }

  const rows: Record<string, unknown>[] = [];
  for (const agent of [none, few, all]) {
    await send(agent.id, 'hello');
    const threadId = core.require(agent.id).mainThreadId as string;
    const thread = sessions.thread({ id: threadId });
    if (thread === null) throw new Error('no conversation');
    const turnMs: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      await send(agent.id, 'hello');
      turnMs.push(performance.now() - t0);
    }
    const callMs: number[] = [];
    const reached = (): number =>
      [...servers.values()].reduce(
        (n, server) => n + server.calls.filter((call) => call === 'report_001').length,
        0,
      );
    const reachedBefore = reached();
    if (agent.id !== none.id) {
      const first = core.apps.get(apps[0] as string);
      const slug = first === null ? '' : first.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      for (let i = 0; i < RUNS; i++) {
        const t0 = performance.now();
        await send(agent.id, `call app-${slug}.report_001 {}`);
        callMs.push(performance.now() - t0);
      }
    }
    // Last: a session started again re-grants the hub, which retires the running session’s pass.
    const startMs: number[] = [];
    let offered = { servers: 0, count: 0, bytes: 0 };
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      const contribution = await core.contribute(thread);
      startMs.push(performance.now() - t0);
      if (i === 0) {
        const refs = contribution?.toolServers ?? [];
        const own = refs.filter((ref) => ref.name.startsWith('app-'));
        offered = { servers: own.length, count: 0, bytes: 0 };
        for (const ref of own) {
          const listed = await listTools(ref.url, ref.headers);
          offered.count += listed.count;
          offered.bytes += listed.bytes;
        }
      }
    }
    rows.push({
      agent: agent.name,
      appsOn: offered.servers,
      toolsOffered: offered.count,
      toolBytes: offered.bytes,
      approxTokens: Math.round(offered.bytes / 4),
      sessionStartMs: median(startMs),
      turnMs: median(turnMs),
      appCallTurnMs: callMs.length === 0 ? null : median(callMs),
      appCallsReached: reached() - reachedBefore,
    });
  }
  const machine = load();
  const result = {
    at: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    toolsPerApp: TOOLS,
    connectWithKeyMs: { median: median(connectMs), max: Math.round(Math.max(...connectMs)) },
    rows,
    machine: {
      busyPercent: machine,
      cores: cpus().length,
      model: cpus()[0]?.model ?? '',
      memoryFreeGB: Math.round((freemem() / 2 ** 30) * 10) / 10,
      memoryGB: Math.round((totalmem() / 2 ** 30) * 10) / 10,
    },
  };
  say(JSON.stringify(result, null, 2));
  if (values.out !== undefined) {
    const out = resolve(values.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  }
} finally {
  await test.dispose();
  for (const server of servers.values()) await server.close();
  rmSync(dir, { recursive: true, force: true });
}
