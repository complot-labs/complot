// A stand-in for a coding tool in a terminal, for the README's pictures: it waits for one
// message, then writes the lines it was given and says how it stands, as the real ones do
// (window title, status reports). No model, no network, nothing of the folder is read.
//
//   node media-terminal.mjs <story.json> <tool> [the tool's own switches]
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const [file, tool, ...args] = process.argv.slice(2);
const out = (text) => process.stdout.write(text);
if (args.includes('--help')) {
  out('Usage: stand-in [options]\n  --session-id <uuid>\n  --resume [id]\n');
  process.exit(0);
}
if (args.includes('--version')) {
  out('1.0.0\n');
  process.exit(0);
}
const story = JSON.parse(readFileSync(file, 'utf8')).find((one) => one.tool === tool);
const APP = { claude: 'claude-code', codex: 'codex', opencode: 'opencode' }[tool] ?? tool;
const base64 = (text) => Buffer.from(text).toString('base64');
const status = (pairs) => out(`\x1b]7501;${pairs}:app=${APP}\x1b\\`);
const title = (text) => out(`\x1b]0;${text}\x07`);
// Colours of the terminal's own table: the app draws those as text too.
const paint = (code, text) => `\x1b[${code}m${text}\x1b[0m`;
const ACCENT = {
  claude: '38;5;173',
  codex: '38;5;111',
  opencode: '38;5;180',
};
const accent = ACCENT[tool] ?? '1';

/** Words wrapped to the width of the terminal, `indent` before each line after the first. */
function wrap(text, indent = '  ') {
  const width = Math.max(24, Math.min(process.stdout.getWindowSize()[0], 120) - 4);
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line !== '' && `${line} ${word}`.length > width) {
      lines.push(line);
      line = word;
    } else line = line === '' ? word : `${line} ${word}`;
  }
  lines.push(line);
  return lines.join(`\r\n${indent}`);
}

function draw() {
  out('\x1b[2J\x1b[3J\x1b[H\r\n');
  out(`  ${paint(accent, '>')} ${paint('1', wrap(story.asked, '    '))}\r\n\r\n`);
  for (const line of story.lines) {
    const kind = line[0];
    const rest = line.slice(2);
    if (kind === '*') {
      const [verb, ...what] = rest.split(' ');
      out(`  ${paint('32', '●')} ${paint('1', verb)} ${what.join(' ')}\r\n`);
    } else if (kind === '|') out(`  ${paint('90', `│ ${rest}`)}\r\n`);
    else if (kind === '+') out(`  ${paint('48;5;235;32', ` + ${rest} `)}\r\n`);
    else if (kind === '-') out(`  ${paint('48;5;235;31', ` - ${rest} `)}\r\n`);
    else if (kind === '?') out(`  ${paint('33;1', '?')} ${paint('1', rest)}\r\n`);
    else out(line === '' ? '\r\n' : `  ${wrap(line)}\r\n`);
  }
  if (story.state === 'done') out(`\r\n  ${paint(accent, '>')} `);
}

title(tool);
status('state=idle');
out(`\r\n  ${paint(accent, '>')} `);
const input = createInterface({ input: process.stdin });
input.once('line', () => {
  const topic = `title=${base64(story.topic)}`;
  status(tool === 'opencode' ? `state=working:${topic}` : 'state=working');
  title(
    tool === 'claude'
      ? `◐ ${story.topic}`
      : tool === 'opencode'
        ? `OC | ${story.topic}`
        : `⠹ ${story.topic} | storefront`,
  );
  draw();
  setTimeout(() => {
    if (story.state === 'done') {
      status('state=done');
      title(`${story.topic} | storefront`);
    }
    if (story.state === 'blocked') {
      status(`state=blocked:kind=permission:msg=${base64('Run pnpm db:migrate')}`);
    }
  }, 2500);
  // The console says its new size only when asked: drawn again once it changed.
  let columns = process.stdout.getWindowSize()[0];
  setInterval(() => {
    process.stdout._refreshSize?.();
    const now = process.stdout.getWindowSize()[0];
    if (now === columns) return;
    columns = now;
    draw();
  }, 250);
});
setInterval(() => undefined, 60_000);
