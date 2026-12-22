// A stand-in for a coding tool, in a real terminal: it says what the real ones say (titles, status
// reports, a log of prompts, how to come back) and answers one line at a time. No model, no network.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join } from 'node:path';

const [tool, ...args] = process.argv.slice(2);
const home = process.env.USERPROFILE;
const cwd = process.cwd();
const out = (text) => process.stdout.write(text);
const title = (text) => out(`\x1b]0;${text}\x07`);
const status = (pairs) => out(`\x1b]7501;${pairs}:app=${tool}\x1b\\`);
const base64 = (text) => Buffer.from(text).toString('base64');

if (args.includes('--help')) {
  out('Usage: stand-in [options]\n  --session-id <uuid>\n  --resume [id]\n  --no-daemon\n');
  process.exit(0);
}
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const resumed = after('--resume') ?? after('resume');
let id = resumed ?? after('--session-id') ?? randomUUID();

const kept = (session) =>
  tool === 'claude'
    ? join(home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${session}.jsonl`)
    : join(home, '.codex', 'sessions', `${session}.jsonl`);
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, text);
};
if (resumed !== undefined && !existsSync(kept(resumed))) {
  out(`No conversation found with session ID: ${resumed}\r\n`);
  process.exit(1);
}
const where = () => {
  if (tool !== 'claude') return;
  const file = join(home, '.claude', 'sessions', `${process.pid}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: id, cwd }));
};
const named = (topic) =>
  title(
    tool === 'claude'
      ? `✳ ${topic ?? 'Claude Code'}`
      : [topic, basename(cwd)].filter(Boolean).join(' | '),
  );

where();
out(`ready ${resumed === undefined ? 'new' : 'resumed'} ${id}\r\n`);
named(resumed === undefined ? null : 'Kept topic');
status('state=idle');

const turn = async (line) => {
  write(kept(id), `${JSON.stringify({ line })}\n`);
  if (tool === 'codex') {
    const said = { session_id: id, ts: Math.floor(Date.now() / 1000), text: line };
    write(join(home, '.codex', 'history.jsonl'), `${JSON.stringify(said)}\n`);
  }
  status('state=working');
  await new Promise((resolve) => setTimeout(resolve, 200));
  named(line);
  if (line.startsWith('ask')) {
    status(`state=blocked:kind=question:msg=${base64('Which color?')}`);
    return;
  }
  if (line.startsWith('long')) return;
  if (line.startsWith('serve')) {
    const server = createServer((_request, response) => {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><title>made</title>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    out(`\r\nLocal: http://localhost:${server.address().port}/\r\n`);
  }
  if (line.startsWith('break')) status(`state=error:msg=${base64('No credit')}`);
  else status(`state=done:msg=${base64('All done')}`);
};

process.stdin.setRawMode?.(true);
let typed = '';
process.stdin.on('data', (data) => {
  for (const key of data.toString()) {
    if (key !== '\r') {
      typed += key;
      continue;
    }
    const line = typed.trim();
    typed = '';
    if (line === '/clear') {
      id = randomUUID();
      where();
      named(null);
      status('state=idle');
    } else if (line === '/quit') {
      status('state=clear');
      out(tool === 'claude' ? `\r\nclaude --resume ${id}\r\n` : `\r\n  codex resume ${id}\r\n`);
      setTimeout(() => process.exit(0), 50);
    } else void turn(line);
  }
});
