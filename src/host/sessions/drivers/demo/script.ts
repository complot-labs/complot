import { ASK_DENIED, ASK_WAITING } from '../../../../shared/asks';
import type { PlanStep, ToolCall } from '../../../../shared/sessions';
import type { DriverMedia } from '../../driver';
import { demoGreeting } from './greeting';
import { chartPng, clipWebm, dataCsv, reportPdf, screenPng } from './pictures';

/**
 * The demo driver's scripted turns. Deterministic: the same prompt always
 * plays the same turn. A prompt picks its script by keyword:
 *
 *   tools     every tool category, a sub-agent with a child call, a plan
 *   subagents three sub-agents, two of them at once, each with steps of its own
 *   approve   an approval request for a harmless command
 *   question  a question with options
 *   decide    an approval whose list has no decline (accept, for the session, cancel)
 *   secret    a question whose answer is a secret
 *   setup     a warning that commands cannot run yet, with the fix the tool names
 *   limit     a plan usage notice and a limits report; with `reached`, the
 *             plan's limit reached (every session of the demo tool is at it
 *             until its 5-hour window resets); `reached in 8 seconds` makes
 *             that reset come 8 seconds later, so it can be seen lifting
 *   fail      a turn that fails
 *   slow      a long answer, streamed slowly (for interrupt and steer)
 *   plan      a plan one step in, the slow answer under it, then the plan done
 *   all       everything above that does not fail, in one turn
 *   pictures  steps that see pictures (screenshots, pictures in the folder) and
 *             write a chart, a PDF and a CSV; with `hold`, it waits before writing
 *   media     a turn that makes a picture and a two-second video, and names both
 *             in its answer (out/chart.png, out/clip.webm)
 *   typeerror writes `src/total.ts` with a type error; a prompt that carries the compiler's
 *             code for it (TS2322, as a failed check sent back does) writes it mended
 *   whoami    an answer that quotes the instructions the session was given
 *   anything  reasoning and an answer with markdown and code
 *
 * Lines of the form `call <server>.<tool> {json arguments} [within <ms>]`
 * call that tool on the tool servers the session was given, in order, the
 * way a coding tool does (over HTTP, with the server's headers); `within`
 * gives up on the call after that long, like a tool's own call timeout.
 * A prompt with such lines plays only those calls.
 *
 * Quoted lines (starting with `>`) pick nothing: an answer relayed from
 * another agent, a room's transcript or a briefing's facts arrive quoted, so
 * their words never steer the script of the agent that reads them.
 */

export type Step =
  | { readonly type: 'reasoning'; readonly text: string }
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'tool';
      readonly id: string;
      readonly call: Omit<ToolCall, 'startedAt' | 'endedAt' | 'status'>;
      readonly result: 'done' | 'failed';
      readonly output?: string;
      /** What the call's result carries besides text (a screenshot). */
      readonly media?: readonly DriverMedia[];
      /** A file in the folder the call looks at: written first when it is not there. */
      readonly ensure?: { readonly path: string; readonly bytes: () => Buffer };
      /** A file the call writes into the folder before it finishes. */
      readonly write?: { readonly path: string; readonly bytes: () => Buffer };
    }
  /** A call that starts and keeps running while the steps after it play (a sub-agent at work). */
  | {
      readonly type: 'start';
      readonly id: string;
      readonly call: Omit<ToolCall, 'startedAt' | 'endedAt' | 'status'>;
    }
  /** The end of a call a `start` step left running, with what it gave back. */
  | {
      readonly type: 'finish';
      readonly id: string;
      readonly result: 'done' | 'failed';
      readonly output: string;
    }
  | { readonly type: 'plan'; readonly steps: readonly PlanStep[] }
  | {
      readonly type: 'approval';
      readonly id: string;
      readonly command: string;
      /** The tool's decisions have no decline: accept, accept for the session, cancel. */
      readonly decisions?: boolean;
    }
  | { readonly type: 'question' }
  /** A plan the person approves before the work starts. */
  | { readonly type: 'proposal' }
  | { readonly type: 'secret' }
  | { readonly type: 'setup' }
  | { readonly type: 'limit'; readonly reached?: boolean; readonly liftMs?: number }
  | { readonly type: 'fail'; readonly error: string }
  /** `paced`: `ms` is at the demo's usual pace and scales with it (a test plays it faster). */
  | { readonly type: 'pause'; readonly ms: number; readonly paced?: boolean }
  | { readonly type: 'whoami' }
  /** Says which account it runs as: the one in the home it was started in. */
  | { readonly type: 'whichAccount' }
  | {
      readonly type: 'call';
      readonly id: string;
      readonly server: string;
      readonly tool: string;
      readonly args: Readonly<Record<string, unknown>>;
      readonly withinMs: number | null;
    };

const CALL =
  /^\s*call\s+([a-z][a-z0-9-]*)\.([a-z][a-z0-9_]*)\s*(\{.*\})?\s*(?:within\s+(\d+))?\s*$/;

/**
 * What the demo agent says after a tool call, in a sentence of its own, as a
 * model would; nothing when the call left a card that says it. It never repeats
 * the tool's result: that is written for the model and stays in the tool's card.
 */
export function saidAfterCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  ok: boolean,
  output = '',
): string {
  const named = (key: string): string | null => {
    const value = args[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 80) : null;
  };
  // Asked the person, as the app told it: it says what it waits for, or that it stops.
  if (!ok && output.trimStart().startsWith(ASK_WAITING)) {
    return 'I asked you first. I will go on once you answer.';
  }
  if (!ok && output.trimStart().startsWith(ASK_DENIED)) return 'Understood. I will not do that.';
  // A task not taken: its card says why and carries what fixes it.
  if (!ok && tool === 'assign') return '';
  if (!ok) return 'That did not work. I will try another way.';
  switch (tool) {
    // The task's card names the agent and the task: handing it on adds no sentence.
    case 'assign':
      return '';
    // The plan is drawn where it was made, and says what changed in it.
    case 'plan':
    case 'change_plan':
    case 'work_in_code':
      return '';
    // The new agent's card names it, its role and its way in: making it adds no sentence.
    case 'create_agent':
      return '';
    // Only looking at the team or its tasks: nothing new to say.
    case 'team_status':
    case 'delegations':
      return '';
    // Answered (or passed on to the person) for an agent: its step says which.
    case 'answer_question':
      return '';
    case 'send_message': {
      const to = named('to');
      return to === null ? 'I sent the message.' : `I wrote to ${to}.`;
    }
    case 'mention': {
      const agent = named('agent');
      return agent === null ? 'I brought someone in.' : `I brought ${agent} in.`;
    }
    case 'propose_agent': {
      const name = named('name');
      return name === null ? 'I suggested a new agent.' : `I suggested a new agent, ${name}.`;
    }
    case 'propose_team':
      return 'I suggested a team for you to look at.';
    case 'suggest_routine': {
      const name = named('name');
      return name === null ? 'I suggested a routine.' : `I suggested a routine, ${name}.`;
    }
    case 'create_routine': {
      const name = named('name');
      return name === null ? 'I set up a routine.' : `I set up a routine, ${name}.`;
    }
    case 'remember':
      return 'I will remember that.';
    case 'forget':
      return 'I forgot that.';
    case 'ask':
      return 'I asked you.';
    // The bell line is the news: nothing after it says it again.
    case 'notify':
      return '';
    // A watch started says what it waits for; its end has a line of its own; a list is no news.
    case 'watch_page':
    case 'watch_address':
    case 'watch_app': {
      const name = named('name');
      return name === null
        ? 'I will tell you when it changes.'
        : `I will tell you when ${name} changes.`;
    }
    case 'stop_watch':
    case 'list_watches':
      return '';
    default:
      return 'Done.';
  }
}

/** A `say` line: what the demo answers, word for word (a picture's run says what it found). */
const SAY = /^\s*say\s+(.+?)\s*$/;
/** `wait 4000 ms`, `write src/a.ts 30 lines`, `fail with <words>`: a turn of a plan, played whole. */
const WAIT = /^\s*wait\s+(\d+)\s+ms\s*$/;
const WRITE = /^\s*write\s+(\S+)\s+(\d+)\s+lines\s*$/;
const FAIL = /^\s*fail\s+with\s+(.+?)\s*$/;

/** The `call`, `say`, `wait`, `write` and `fail` lines of a prompt, as steps; `\n` in `say` is a line break. */
export function callSteps(prompt: string): Step[] {
  const steps: Step[] = [];
  for (const line of prompt.split(/\r?\n/)) {
    const said = SAY.exec(line);
    if (said !== null) {
      steps.push({ type: 'text', text: (said[1] ?? '').replaceAll('\\n', '\n') });
      continue;
    }
    const wait = WAIT.exec(line);
    if (wait !== null) {
      steps.push({ type: 'pause', ms: Number(wait[1]) });
      continue;
    }
    const failed = FAIL.exec(line);
    if (failed !== null) {
      steps.push({ type: 'fail', error: failed[1] ?? '' });
      continue;
    }
    const wrote = WRITE.exec(line);
    if (wrote !== null) {
      const lines = Array.from(
        { length: Number(wrote[2]) },
        (_, at) => `export const line${at + 1} = ${at + 1};`,
      );
      steps.push(
        make(`write-${steps.length + 1}`, wrote[1] ?? '', () =>
          Buffer.from(`${lines.join('\n')}\n`),
        ),
      );
      continue;
    }
    const match = CALL.exec(line);
    if (match === null) continue;
    let args: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(match[3] ?? '{}');
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      steps.push({ type: 'text', text: `Not valid arguments: ${match[3]}` });
      continue;
    }
    steps.push({
      type: 'call',
      id: `call-${steps.length + 1}`,
      server: match[1] ?? '',
      tool: match[2] ?? '',
      args,
      withinMs: match[4] === undefined ? null : Number(match[4]),
    });
  }
  return steps;
}

const ANSWER = `Here is a short answer with **bold** text, a list and some code.

- First point, with \`inline code\`
- Second point

\`\`\`ts
export function add(a: number, b: number): number {
  return a + b;
}
\`\`\`

That is all.`;

const SLOW = Array.from(
  { length: 40 },
  (_, index) => `Line ${index + 1} of a long answer that streams slowly.`,
).join('\n');

const PLAN: readonly PlanStep[] = [
  { text: 'Read the project layout', status: 'done' },
  { text: 'Change the greeting', status: 'active' },
  { text: 'Run the tests', status: 'pending' },
];

const PATCH = `--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,3 +1,3 @@
 export function greet(name: string): string {
-  return 'Hello ' + name;
+  return \`Hello, \${name}!\`;
 }
`;

function toolSteps(): Step[] {
  return [
    {
      type: 'tool',
      id: 'read-1',
      call: {
        name: 'Read',
        category: 'read',
        title: 'src/greet.ts',
        detail: { type: 'read', path: 'src/greet.ts' },
        parentItemId: null,
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'search-1',
      call: {
        name: 'Grep',
        category: 'search',
        title: 'greet(',
        detail: { type: 'search', query: 'greet(', matches: 3 },
        parentItemId: null,
      },
      result: 'done',
    },
    { type: 'plan', steps: PLAN },
    {
      type: 'tool',
      id: 'edit-1',
      call: {
        name: 'Edit',
        category: 'edit',
        title: 'src/greet.ts',
        detail: { type: 'edit', path: 'src/greet.ts', added: 1, removed: 1, patch: PATCH },
        parentItemId: null,
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'command-1',
      call: {
        name: 'Bash',
        category: 'command',
        title: 'npm test',
        detail: {
          type: 'command',
          command: 'npm test',
          cwd: null,
          output: '',
          truncated: false,
          exitCode: null,
        },
        parentItemId: null,
      },
      result: 'done',
      output: '3 passed\n',
    },
    {
      type: 'tool',
      id: 'fetch-1',
      call: {
        name: 'WebFetch',
        category: 'fetch',
        title: 'https://example.com/',
        detail: { type: 'fetch', url: 'https://example.com/' },
        parentItemId: null,
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'browser-1',
      call: {
        name: 'browser_open',
        category: 'browser',
        title: 'http://localhost:5173/',
        detail: { type: 'generic', input: '{"url":"http://localhost:5173/"}', output: 'opened' },
        parentItemId: null,
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'agent-1',
      call: {
        name: 'Agent',
        category: 'agent',
        title: 'Check the other callers',
        detail: { type: 'generic', input: 'Check the other callers', output: null },
        parentItemId: null,
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'agent-1-read',
      call: {
        name: 'Read',
        category: 'read',
        title: 'src/app.ts',
        detail: { type: 'read', path: 'src/app.ts' },
        parentItemId: 'agent-1',
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'todo-1',
      call: {
        name: 'TodoWrite',
        category: 'todo',
        title: '3 steps',
        detail: null,
        parentItemId: null,
      },
      result: 'done',
    },
    {
      type: 'tool',
      id: 'other-1',
      call: {
        name: 'Notify',
        category: 'other',
        title: 'the team',
        detail: { type: 'generic', input: '{}', output: null },
        parentItemId: null,
      },
      result: 'failed',
    },
    { type: 'plan', steps: PLAN.map((step) => ({ ...step, status: 'done' })) },
  ];
}

/** A sub-agent started the way Claude Code starts one: its description, its type, its prompt. */
function startAgent(id: string, description: string, kind: string, prompt: string): Step {
  return {
    type: 'start',
    id,
    call: {
      name: 'Agent',
      category: 'agent',
      title: description,
      detail: {
        type: 'generic',
        input: JSON.stringify({ description, subagent_type: kind, prompt }),
        output: null,
      },
      parentItemId: null,
    },
  };
}

/** One step a sub-agent takes. */
function agentStep(
  id: string,
  parent: string,
  call: Pick<ToolCall, 'name' | 'category' | 'title' | 'detail'>,
): Step {
  return { type: 'tool', id, call: { ...call, parentItemId: parent }, result: 'done' };
}

const AGENT_PAUSE = 2500;

/** Three sub-agents: two at once, a third once the first is back; each with steps of its own. */
export function agentSteps(): Step[] {
  const read = (path: string) =>
    ({ name: 'Read', category: 'read', title: path, detail: { type: 'read', path } }) as const;
  const grep = (query: string) =>
    ({
      name: 'Grep',
      category: 'search',
      title: query,
      detail: { type: 'search', query, matches: 3 },
    }) as const;
  return [
    { type: 'reasoning', text: 'Three parts can run side by side. I will hand them out.' },
    startAgent(
      'agent-routes',
      'Map the routes',
      'Explore',
      'List every route in src/ and the file that handles it. Report a short table.',
    ),
    startAgent(
      'agent-tests',
      'Check the tests',
      'general-purpose',
      'Run the test suite and report which tests fail, with the first error of each.',
    ),
    agentStep('agent-routes-1', 'agent-routes', grep('router.get')),
    agentStep('agent-tests-1', 'agent-tests', {
      name: 'Bash',
      category: 'command',
      title: 'npm test',
      detail: {
        type: 'command',
        command: 'npm test',
        cwd: null,
        output: '',
        truncated: false,
        exitCode: null,
      },
    }),
    { type: 'pause', ms: AGENT_PAUSE, paced: true },
    agentStep('agent-routes-2', 'agent-routes', read('src/routes.ts')),
    agentStep('agent-tests-2', 'agent-tests', read('test/routes.test.ts')),
    { type: 'pause', ms: AGENT_PAUSE, paced: true },
    {
      type: 'finish',
      id: 'agent-routes',
      result: 'done',
      output: '| Route | File |\n|---|---|\n| `/` | src/routes.ts |\n| `/notes` | src/notes.ts |',
    },
    startAgent(
      'agent-notes',
      'Read the changelog',
      'Explore',
      'Read CHANGELOG.md and say what changed in the last release.',
    ),
    agentStep('agent-notes-1', 'agent-notes', read('CHANGELOG.md')),
    { type: 'pause', ms: AGENT_PAUSE, paced: true },
    { type: 'finish', id: 'agent-tests', result: 'done', output: 'All 42 tests pass.' },
    agentStep('agent-notes-2', 'agent-notes', grep('breaking')),
    { type: 'pause', ms: AGENT_PAUSE, paced: true },
    {
      type: 'finish',
      id: 'agent-notes',
      result: 'done',
      output: 'The last release renamed `/list` to `/notes`. Nothing else changed.',
    },
    {
      type: 'text',
      text: 'Two routes, all 42 tests pass, and the last release renamed `/list` to `/notes`.',
    },
  ];
}

function screenshot(id: string, seed: number): Step {
  return {
    type: 'tool',
    id,
    call: {
      name: 'screenshot',
      category: 'browser',
      title: 'Screenshot',
      detail: { type: 'generic', input: '{}', output: null },
      parentItemId: null,
    },
    result: 'done',
    media: [{ type: 'inline', mime: 'image/png', data: screenPng(seed).toString('base64') }],
  };
}

function look(id: string, path: string, seed: number): Step {
  return {
    type: 'tool',
    id,
    call: {
      name: 'Read',
      category: 'read',
      title: path,
      detail: { type: 'read', path },
      parentItemId: null,
    },
    result: 'done',
    ensure: { path, bytes: () => screenPng(seed) },
  };
}

function make(id: string, path: string, bytes: () => Buffer): Step {
  return {
    type: 'tool',
    id,
    call: {
      name: 'Write',
      category: 'edit',
      title: path,
      detail: { type: 'edit', path, added: 0, removed: 0, patch: null },
      parentItemId: null,
    },
    result: 'done',
    write: { path, bytes },
  };
}

/** A TypeScript file with a type error (TS2322), and the same file mended. */
const BROKEN_TOTAL = "export const total: number = 'twelve';\n";
const MENDED_TOTAL = 'export const total: number = 12;\n';

const PICTURES_ANSWER = `The page matches the mockups. I drew the quarter numbers:

![Revenue by quarter](out/chart.png)

The [report](out/report.pdf) and the [data](out/data.csv) are next to it.`;

/**
 * A turn that sees six pictures and makes a picture and two files. Its
 * screenshots follow the words of the message: another message, other pictures.
 */
function pictureSteps(hold: boolean, salt: number): Step[] {
  return [
    { type: 'reasoning', text: 'I will look at the page and the mockups, then draw the numbers.' },
    screenshot('shot-1', salt),
    look('look-1', 'design/mockup.png', 1),
    screenshot('shot-2', salt + 2),
    look('look-2', 'design/header.png', 3),
    screenshot('shot-3', salt + 5),
    screenshot('shot-4', salt + 6),
    ...(hold ? [{ type: 'pause', ms: 10 * 60_000 } as const] : []),
    make('make-1', 'out/chart.png', chartPng),
    make('make-2', 'out/report.pdf', reportPdf),
    make('make-3', 'out/data.csv', dataCsv),
    { type: 'text', text: PICTURES_ANSWER },
  ];
}

const MEDIA_ANSWER = `I drew the chart and rendered a short clip of it:

![Revenue by quarter](out/chart.png)

[The clip](out/clip.webm) runs two seconds.`;

/** A turn that makes a picture and a video: a chart, then a clip a script renders. */
function mediaSteps(): Step[] {
  return [
    { type: 'reasoning', text: 'I will draw the chart, then render a short clip of it.' },
    make('media-1', 'out/chart.png', chartPng),
    make('media-2', 'out/clip.webm', clipWebm),
    { type: 'text', text: MEDIA_ANSWER },
  ];
}

/**
 * The app's first message to a new agent (the agents engine writes it in the screen's
 * language), and the demo tool's answer to it: one neutral line that fits any role, so a
 * picture never shows the sample answer as that agent's own words.
 */
const FIRST_ANSWERS: readonly (readonly [string, string])[] = [
  ['Introduce yourself in a sentence or two', 'Hello. What should I start with?'],
  ['Preséntate en una o dos frases', 'Hola. ¿Con qué empiezo?'],
];

/** What the app says in front of the person's words, one paragraph each: never read as theirs. */
const FROM_APP = /^\(From the app: [^\n]*\)\n\n/;

/**
 * Asked to ask again what it was asking when the app closed: it asks it anew, as a tool does; an
 * answer or other words of the person go on as any message.
 */
function askedAgain(note: string): Step | null {
  if (!note.includes('not a permission')) return null;
  const command = /[«¿](?:Run|Ejecutar) ([^?»]+)\?»/.exec(note)?.[1];
  if (command !== undefined) return { type: 'approval', id: 'approval-again', command };
  if (note.includes(PROPOSAL_TITLE)) return { type: 'proposal' };
  return { type: 'question' };
}

/** The plan the demo tool puts to the person. */
export const PROPOSAL_TITLE = 'Cache the product pictures';
export const PROPOSAL = `1. Keep each picture once, under the hash of its contents
2. Serve the small size in the list and the full one on the product page
3. Drop what no page has asked for in 30 days

The first visit after a release stays as slow as it is today.`;

export function scriptFor(message: string): Step[] {
  let prompt = message;
  for (let note = FROM_APP.exec(prompt); note !== null; note = FROM_APP.exec(prompt)) {
    const again = askedAgain(note[0]);
    if (again !== null) return [again];
    prompt = prompt.slice(note[0].length);
  }
  // The chief speaks first: a hello written only from the facts it was given.
  const greeting = demoGreeting(prompt);
  if (greeting !== null) return [{ type: 'text', text: greeting }];
  const calls = callSteps(prompt);
  if (calls.length > 0) return calls;
  const first = FIRST_ANSWERS.find(([asked]) => prompt.includes(asked));
  if (first !== undefined) return [{ type: 'text', text: first[1] }];
  const own = prompt
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('\n')
    // What the app adds behind a message (the time, what a team does) is not the person's words.
    .replace(/\n\n\(Now: [\s\S]*\)$/, '');
  // A tool's name (`answer_question`) is one word: the app's own messages name tools.
  const words = new Set(own.toLowerCase().split(/[^a-z_]+/));
  const has = (word: string): boolean => words.has(word);
  if (has('whoami')) return [{ type: 'whoami' }];
  if (has('whichaccount')) return [{ type: 'whichAccount' }];
  // A turn that leaves a type error in the folder, for the project's own checks to find; the
  // failure sent back (it carries the compiler's code for it) mends it.
  // Each thinks a moment before it writes, as a tool does: the app's picture of the folder before
  // the turn is taken as the turn starts, and a write in the same instant would be inside it.
  if (has('typeerror')) {
    return [
      { type: 'reasoning', text: 'The total goes in its own file.' },
      { type: 'pause', ms: 1500 },
      make('total-1', 'src/total.ts', () => Buffer.from(BROKEN_TOTAL)),
      { type: 'text', text: 'I added the order total in `src/total.ts`.' },
    ];
  }
  if (own.includes('TS2322')) {
    return [
      { type: 'reasoning', text: 'The check says the total is a string.' },
      { type: 'pause', ms: 1500 },
      make('total-2', 'src/total.ts', () => Buffer.from(MENDED_TOTAL)),
      { type: 'text', text: 'The total is a number now.' },
    ];
  }
  if (has('fail')) {
    return [
      // What a tool says before it fails stays above the failure: a sentence, not a line that
      // reads as work still going on.
      { type: 'text', text: 'I will start with the first file.' },
      { type: 'fail', error: 'The demo tool failed on purpose.' },
    ];
  }
  if (has('slow')) {
    return [
      { type: 'text', text: SLOW },
      { type: 'pause', ms: 50 },
    ];
  }
  if (has('all')) {
    return [
      { type: 'reasoning', text: 'Let me plan this.' },
      ...toolSteps(),
      { type: 'approval', id: 'approval-1', command: 'git status' },
      { type: 'question' },
      { type: 'limit' },
      { type: 'text', text: ANSWER },
    ];
  }
  if (has('tools')) return [...toolSteps(), { type: 'text', text: 'Done.' }];
  if (has('subagents')) return agentSteps();
  if (has('pictures')) {
    const salt = ([...prompt].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 997) * 7;
    return pictureSteps(has('hold'), salt);
  }
  if (has('media')) return mediaSteps();
  if (has('approve')) {
    return [{ type: 'approval', id: 'approval-1', command: 'git status' }];
  }
  if (has('question')) return [{ type: 'question' }];
  if (has('propose')) return [{ type: 'proposal' }];
  if (has('decide')) {
    return [{ type: 'approval', id: 'approval-1', command: 'npm install', decisions: true }];
  }
  if (has('secret')) return [{ type: 'secret' }];
  if (has('setup')) {
    return [{ type: 'setup' }, { type: 'text', text: 'I could not run the command.' }];
  }
  if (has('limit')) {
    const lift = /\bin\s+(\d{1,4})\s+seconds?\b/i.exec(own);
    return [
      {
        type: 'limit',
        ...(has('reached') ? { reached: true } : {}),
        ...(has('reached') && lift !== null ? { liftMs: Number(lift[1]) * 1000 } : {}),
      },
      { type: 'text', text: 'Noted.' },
    ];
  }
  // After every other keyword: a prompt that names one of those plays as it always did.
  if (has('plan')) {
    return [
      { type: 'plan', steps: PLAN },
      { type: 'text', text: SLOW },
      { type: 'pause', ms: 50 },
      { type: 'plan', steps: PLAN.map((step) => ({ ...step, status: 'done' })) },
    ];
  }
  return [
    { type: 'reasoning', text: 'The person wants a short answer.' },
    { type: 'text', text: ANSWER },
  ];
}

/** Splits text into stream deltas of a few words. */
export function chunks(text: string, size = 12): string[] {
  const out: string[] = [];
  for (let index = 0; index < text.length; index += size) out.push(text.slice(index, index + size));
  return out;
}
