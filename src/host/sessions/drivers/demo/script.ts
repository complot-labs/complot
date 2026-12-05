import type { PlanStep, ToolCall } from '../../../../shared/sessions';

/**
 * The demo driver's scripted turns. Deterministic: the same prompt always
 * plays the same turn. A prompt picks its script by keyword:
 *
 *   tools     every tool category, a sub-agent with a child call, a plan
 *   approve   an approval request for a harmless command
 *   question  a question with options
 *   decide    an approval whose list has no decline (accept, for the session, cancel)
 *   secret    a question whose answer is a secret
 *   setup     a warning that commands cannot run yet, with the fix the tool names
 *   limit     a plan usage notice and a limits report
 *   fail      a turn that fails
 *   slow      a long answer, streamed slowly (for interrupt and steer)
 *   all       everything above that does not fail, in one turn
 *   anything  reasoning and an answer with markdown and code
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
  | { readonly type: 'secret' }
  | { readonly type: 'setup' }
  | { readonly type: 'limit' }
  | { readonly type: 'fail'; readonly error: string }
  | { readonly type: 'pause'; readonly ms: number };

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
        title: 'done',
        detail: { type: 'generic', input: '{}', output: null },
        parentItemId: null,
      },
      result: 'failed',
    },
    { type: 'plan', steps: PLAN.map((step) => ({ ...step, status: 'done' })) },
  ];
}

export function scriptFor(prompt: string): Step[] {
  const words = new Set(prompt.toLowerCase().split(/[^a-z]+/));
  const has = (word: string): boolean => words.has(word);
  if (has('fail')) {
    return [
      { type: 'text', text: 'Starting…' },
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
  if (has('approve')) {
    return [{ type: 'approval', id: 'approval-1', command: 'git status' }];
  }
  if (has('question')) return [{ type: 'question' }];
  if (has('decide')) {
    return [{ type: 'approval', id: 'approval-1', command: 'npm install', decisions: true }];
  }
  if (has('secret')) return [{ type: 'secret' }];
  if (has('setup')) {
    return [{ type: 'setup' }, { type: 'text', text: 'I could not run the command.' }];
  }
  if (has('limit')) return [{ type: 'limit' }, { type: 'text', text: 'Noted.' }];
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
