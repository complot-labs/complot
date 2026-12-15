/**
 * A stand-in for a coding tool's sign-in command: it prints what a tool's sign-in prints, waits
 * the way one waits, and "signs in" by writing an account file that the demo tool's stand-in
 * reads. Nothing real is signed in to and nothing leaves this computer.
 *
 * The kinds named after a tool (`claude`, `codex`, `grok`, `cursor`, `antigravity`) print,
 * byte for byte and with their timing, what that tool's real sign-in printed when it was started
 * as the app starts it (`signin-shapes.json`, recorded by `scripts/signin-real.ts`; the random
 * values of its addresses replaced). What a tool prints once signed in was never seen (no sign-in
 * is finished): the line after the browser's part is the stand-in's own. The other kinds are
 * shapes the app must also read (a code, choices, a failure…); their pages are
 * `auth.example.com`, a name that resolves nowhere.
 *
 *   node standin-signin.mjs <kind> <folder> [address] [plan]
 *
 * The browser's part is played by the test: it writes `<folder>/approve` when the person would
 * have finished on the page. `<folder>/calls.txt` gets one line per start and per answer read.
 *
 * Other kinds: `page` (an address, then waits), `code` (an address and a one-time code), `choice`
 * (numbered choices, then the page), `list` (a list moved with the arrows), `paste` (asks for
 * the code the page shows), `enter` (waits for Enter, then the page), `fail` (an error and exit
 * 1), `nobody` (ends well with nobody signed in), `hang` (never ends), `tty` (says it needs a
 * terminal), `deaf` (asks, then never reads an answer), `logout` (an added account's sign-out).
 *
 * Started in an added account's home (the variable its tool's maker documents for moving it:
 * `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME`), it signs in there instead: the account file
 * goes into that home, the address is the one in `<folder>/next-address` when the test left one,
 * and the browser's part is `<folder>/approve-home`. `logout` takes the account file out of it.
 *
 * Antigravity has two stores in one home, as the real program does: the person's own sign-in
 * (`<folder>/account.json`, its credential store) and, with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`
 * (named as the variable, the home given), a file in its own home:
 * `<home>/antigravity-cli/antigravity-oauth-token`, where an added account signs in.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const [
  kind = 'page',
  folder = '.',
  given = 'ana.lopez@example.com',
  plan = 'Plus',
  // Optional: the one variable of its tool, and that tool's own home (a test that moves the own
  // homes to scratch folders sets all three variables, so the first one set says nothing).
  variable = '',
  ownHome = '',
] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
// Antigravity's second store: the same home, the sign-in in a file there.
const STORE = 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE';
const moved = variable === '' ? '' : process.env[variable] || '';
const home =
  variable === STORE
    ? moved !== '' && ownHome !== ''
      ? ownHome
      : null
    : variable !== ''
      ? moved !== '' && moved.toLowerCase() !== ownHome.toLowerCase()
        ? moved
        : null
      : process.env.CLAUDE_CONFIG_DIR || process.env.CODEX_HOME || process.env.GROK_HOME || null;
/** Where the account this run signs in to is kept. */
const accountFile =
  home === null
    ? join(folder, 'account.json')
    : variable === STORE
      ? join(home, 'antigravity-cli', 'antigravity-oauth-token')
      : join(home, 'account.json');
const nextAddress = join(folder, 'next-address');
const address =
  home !== null && existsSync(nextAddress) ? readFileSync(nextAddress, 'utf8').trim() : given;
const note = (line) => appendFileSync(join(folder, 'calls.txt'), `${line}\n`);
note(`start ${kind}${home === null ? '' : ' in an added home'}`);

const say = (text) => process.stdout.write(`${text}\n`);
const PAGE = 'https://auth.example.com/authorize?client=standin&state=7f3a';

/** One line from the input, the way a tool reads an answer. */
function ask() {
  return new Promise((resolve) => {
    const lines = createInterface({ input: process.stdin });
    lines.once('line', (line) => {
      lines.close();
      note(
        `answer ${line.length === 0 ? '(enter)' : line.startsWith('\u001b') ? '(arrows)' : 'text'}`,
      );
      resolve(line);
    });
  });
}

/** Waits until the test plays the browser's part. */
function approved() {
  return new Promise((resolve) => {
    const look = setInterval(() => {
      if (existsSync(join(folder, home === null ? 'approve' : 'approve-home'))) {
        clearInterval(look);
        resolve();
      }
    }, 150);
  });
}

/** Prints recorded chunks (`[ms, stream, text]`) at their times. */
async function replay(chunks) {
  let at = 0;
  for (const [ms, stream, text] of chunks) {
    if (ms > at) await new Promise((done) => setTimeout(done, ms - at));
    at = Math.max(at, ms);
    (stream === 'err' ? process.stderr : process.stdout).write(text);
  }
}

const SHAPES = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'signin-shapes.json'), 'utf8'),
);

/** Never ends: the tool waits on something that never comes. */
function forever() {
  setInterval(() => undefined, 1_000);
  return new Promise(() => undefined);
}

function signedIn(chosenPlan = plan) {
  mkdirSync(dirname(accountFile), { recursive: true });
  writeFileSync(accountFile, JSON.stringify({ label: address, plan: chosenPlan }));
}

async function main() {
  switch (kind) {
    case 'claude': {
      // Its own browser start and the address it prints for a person who copies it; that page
      // ends on a code to paste back, which it reads from its input, a line at a time.
      await replay(SHAPES.claude.chunks);
      const browser = approved().then(() => 'browser');
      for (;;) {
        const got = await Promise.race([browser, ask()]);
        if (got === 'browser' || got.includes('#')) break;
        await replay(SHAPES.claude.refused);
      }
      signedIn();
      say('Login successful.');
      return 0;
    }
    case 'codex':
    case 'grok':
    case 'cursor':
    case 'antigravity': {
      await replay(SHAPES[kind].chunks);
      await approved();
      signedIn();
      say(kind === 'grok' || kind === 'cursor' ? `Signed in as ${address}` : 'Signed in.');
      return 0;
    }
    case 'page':
      say('Starting local login server on http://localhost:1455.');
      say('If your browser did not open, navigate to this URL to authenticate:');
      say('');
      say(`  ${PAGE}`);
      await approved();
      signedIn();
      say('Successfully logged in');
      return 0;
    case 'code':
      say('Follow these steps to sign in with device code authorization:');
      say('');
      say('1. Open this link in your browser and sign in to your account');
      say('   https://auth.example.com/device');
      say('');
      say('2. Enter this one-time code (expires in 15 minutes)');
      say('   WDJB-MJHT');
      await approved();
      signedIn();
      say(`Signed in as ${address}`);
      return 0;
    case 'choice': {
      say('How do you want to sign in?');
      say('1. Subscription account');
      say('2. Console account');
      process.stdout.write('Choose a method (1-2): ');
      const answer = (await ask()).trim();
      say(`Opening browser to sign in: ${PAGE}`);
      await approved();
      signedIn(answer === '2' ? 'Console' : plan);
      say('Login successful.');
      return 0;
    }
    case 'list': {
      say('Select login method:');
      say('> Google');
      say('  Other sign-in options');
      const answer = await ask();
      note(`picked ${answer.includes('[B') ? 'second' : 'first'}`);
      say(`Opening browser for Google sign-in: ${PAGE}`);
      await approved();
      signedIn();
      say('Signed in.');
      return 0;
    }
    case 'paste': {
      say(`Browser didn't open? Use the URL below to sign in`);
      say(PAGE);
      say('');
      process.stdout.write('Paste code here if prompted > ');
      const code = (await ask()).trim();
      if (code === '') {
        say('Error: no code was given');
        return 1;
      }
      signedIn();
      say('Login successful.');
      return 0;
    }
    case 'enter':
      say('Sign in to continue. (press Enter to open in browser)');
      await ask();
      say(`Open this URL in your browser to approve: ${PAGE}`);
      await approved();
      signedIn();
      say(`Signed in as ${address}`);
      return 0;
    case 'fail':
      say('Starting login process...');
      process.stderr.write('Error: the sign-in service did not answer (503)\n');
      return 1;
    case 'nobody':
      say('Login was not completed.');
      return 0;
    case 'hang':
      say('Waiting for authentication...');
      await forever();
      return 0;
    case 'tty':
      say('Error: setRawMode failed because it was called on something that is not a TTY');
      await forever();
      return 0;
    case 'deaf':
      say('Select login method:');
      say('> Google');
      say('  Other sign-in options');
      // Reads a terminal of its own: what is typed to it never arrives.
      process.stdin.pause();
      await forever();
      return 0;
    case 'logout':
      if (home === null) {
        say('Error: the stand-in signs out of added accounts only');
        return 1;
      }
      rmSync(accountFile, { force: true });
      say('Successfully logged out');
      return 0;
    default:
      say(`unknown stand-in kind ${kind}`);
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(3);
  },
);
