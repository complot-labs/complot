import { describe, expect, it } from 'vitest';
import { type AgentStatus, APPROVAL_PASSED } from '../../../shared/agents';
import { LATE_ALLOWED, LATE_ANSWERED, PURCHASE_ALLOWED } from '../../../shared/asks';
import { NO_CREDENTIALS } from '../../../shared/browser';
import { activityWords, faceLine, hintWords } from './activity';
import { agentsStrings } from './strings';
import {
  actionWords,
  bareCall,
  callSaid,
  callWords,
  outcomeIsDrawn,
  ownCall,
  refusedCredential,
  siteOf,
  withoutAskedStep,
  withoutLapsedPage,
  withoutRunningPageSteps,
  withoutSaidTwice,
  withoutStandingRequest,
} from './tool-words';

const s = agentsStrings.en;
const es = agentsStrings.es;

const call = (
  name: string,
  input: unknown = {},
  status: 'running' | 'done' | 'failed' | 'denied' = 'done',
) => ({
  name,
  status,
  detail: { type: 'generic', input: JSON.stringify(input), output: null },
});

const status = (more: Partial<AgentStatus>): AgentStatus =>
  ({
    state: 'working',
    activity: null,
    activityKind: null,
    waitingFor: null,
    error: null,
    resetsAt: null,
    ...more,
  }) as unknown as AgentStatus;

describe("the app's own tools, by any spelling", () => {
  it('reads the toolset and the tool', () => {
    expect(ownCall('complot-browser.navigate')).toEqual({ toolset: 'browser', tool: 'navigate' });
    expect(ownCall('mcp__complot-person__ask')).toEqual({ toolset: 'person', tool: 'ask' });
    expect(ownCall('complot-routines/create_routine')).toEqual({
      toolset: 'routines',
      tool: 'create_routine',
    });
    expect(ownCall('complot-memory:remember')).toEqual({ toolset: 'memory', tool: 'remember' });
  });

  it('leaves every other name alone', () => {
    for (const name of [
      'Bash',
      'navigate',
      'mcp__github__create_issue',
      'complot-browser',
      'complot-unknown.thing',
      'browser.navigate',
      '',
    ]) {
      expect(ownCall(name)).toBeNull();
    }
  });

  it('knows a bare name only when it can be no one else’s', () => {
    expect(bareCall('navigate')).toEqual({ toolset: 'browser', tool: 'navigate' });
    expect(bareCall('ask')).toEqual({ toolset: 'person', tool: 'ask' });
    expect(bareCall('create_routine')).toEqual({ toolset: 'routines', tool: 'create_routine' });
    expect(bareCall('propose_team')).toEqual({ toolset: 'agents', tool: 'propose_team' });
    expect(bareCall('read')).toBeNull();
    expect(bareCall('assign')).toBeNull();
    expect(bareCall('mention')).toBeNull();
    expect(bareCall('src/app.ts')).toBeNull();
  });
});

describe('a step in plain words', () => {
  it('says what was done and to what', () => {
    expect(
      callWords(call('complot-browser.navigate', { url: 'https://www.example.com/forms' }), s),
    ).toEqual({ name: 'Opened', target: 'example.com' });
    expect(
      callWords(call('complot-person.ask', { question: 'Which color?', options: ['a'] }), s),
    ).toEqual({ name: 'Asked you', target: null });
    expect(callWords(call('complot-memory.remember', { text: 'Likes gray.' }), s)).toEqual({
      name: 'Saved to its memory',
      target: null,
    });
    expect(
      callWords(call('complot-routines.create_routine', { name: 'Morning summary' }), s),
    ).toEqual({ name: 'Created a routine ·', target: 'Morning summary' });
    expect(callWords(call('mcp__complot-agents__send_message', { to: 'Scout' }), es)).toEqual({
      name: 'Envió un mensaje a',
      target: 'Scout',
    });
    expect(callWords(call('complot-browser.navigate', { action: 'back' }), s)).toEqual({
      name: 'Went back a page',
      target: null,
    });
  });

  it('a call that waits for the person says so, and only while it waits', () => {
    const asking = callWords(call('complot-person.ask', { question: 'Which?' }, 'running'), s);
    expect(asking?.waits).toBe(true);
    const handing = callWords(
      call('complot-browser.ask_person', { reason: 'Sign in' }, 'running'),
      s,
    );
    expect(handing?.waits).toBe(true);
    expect(callWords(call('complot-person.ask', { question: 'Which?' }), s)?.waits).toBeUndefined();
    expect(
      callWords(call('complot-browser.navigate', { url: 'https://a.example' }, 'running'), s)
        ?.waits,
    ).toBeUndefined();
  });

  it('says what the chief of staff did for the team', () => {
    expect(
      callWords(call('complot-agents.assign', { agent: 'Research', task: 'Find it.' }), s),
    ).toEqual({ name: 'Handed a task to', target: 'Research' });
    expect(
      callWords(call('complot-agents.assign', { agent: 'Research', task: 'x' }, 'running'), s),
    ).toEqual({ name: 'Handing over a task', target: 'Research' });
    expect(callWords(call('complot-agents.mention', { agent: 'Writer' }), s)).toEqual({
      name: 'Brought in',
      target: 'Writer',
    });
    // A follow-up is said as one, not as a new task.
    expect(
      callWords(
        call('complot-agents.assign', { agent: 'Research', task: 'x', follow_up: true }),
        s,
      ),
    ).toEqual({ name: 'Followed up with', target: 'Research' });
    expect(
      callWords(call('complot-agents.answer_question', { agent: 'Scout', answer: 'Warm' }), s),
    ).toEqual({ name: 'Answered a question from', target: 'Scout' });
    expect(callWords(call('complot-agents.read_agent', { agent: 'Scout' }), s)).toEqual({
      name: 'Read the work of',
      target: 'Scout',
    });
    expect(
      callWords(call('complot-agents.answer_question', { agent: 'Scout', answer: 'x' }), es),
    ).toEqual({ name: 'Respondió una pregunta de', target: 'Scout' });
    // An approval is passed to the person, not answered, and that is no failure.
    const passed = {
      ...call('complot-agents.answer_question', { agent: 'Scout', answer: 'allow' }),
      detail: {
        type: 'generic',
        input: JSON.stringify({ agent: 'Scout', answer: 'allow' }),
        output: `Scout waits for the person to allow something. ${APPROVAL_PASSED}: it stays with them.`,
      },
    };
    expect(callWords(passed, s)).toMatchObject({
      name: 'Passed Scout’s approval to you',
      target: null,
    });
    expect(callWords(passed, es)).toMatchObject({
      name: 'Dejó pendiente la revisión de Scout',
      target: null,
    });
    // Follow-up, in Spanish as a person says it.
    expect(
      callWords(call('complot-agents.assign', { agent: 'Scout', task: 'x', follow_up: true }), es),
    ).toEqual({ name: 'Pidió un seguimiento a', target: 'Scout' });
    expect(callWords(call('complot-agents.delegations', {}), s)).toEqual({
      name: 'Looked at the tasks it handed out',
      target: null,
    });
    // What an offer is about is on its card, right under the row.
    expect(callWords(call('complot-agents.propose_agent', { name: 'Editor' }), s)).toEqual({
      name: 'Proposed an agent',
      target: null,
    });
    expect(callWords(call('complot-agents.propose_team', { members: [] }), es)).toEqual({
      name: 'Propuso un equipo',
      target: null,
    });
    expect(
      callWords(call('complot-routines.suggest_routine', { name: 'Morning inbox' }), s),
    ).toEqual({ name: 'Suggested a routine', target: null });
    expect(
      callWords(call('complot-routines.suggest_routine', { name: 'x' }, 'running'), s),
    ).toEqual({ name: 'Preparing a proposal', target: null });
  });

  it('ends a routine by its name, never its id, and no dot leads to nothing', () => {
    expect(
      callWords(call('complot-routines.end_routine', { id: 'Parcel check', reason: 'x' }), s),
    ).toEqual({ name: 'Ended a routine ·', target: 'Parcel check' });
    for (const input of [
      { reason: 'every parcel has arrived' },
      { id: '0b6f3a2e-1c4d-4e5f-8a9b-0c1d2e3f4a5b', reason: 'x' },
    ]) {
      expect(callWords(call('complot-routines.end_routine', input), s)).toEqual({
        name: 'Ended a routine',
        target: null,
      });
    }
  });

  it('names a tool in a list of what was done', () => {
    expect(actionWords('complot-browser.ask_person', s)).toBe('Asked you to take over');
    expect(actionWords('ask_person', s)).toBe('Asked you to take over');
    expect(actionWords('complot-routines.create_routine', s)).toBe('Created a routine');
    expect(actionWords('complot-person.ask', es)).toBe('Preguntó');
    // Another tool's action is named as a step row names it, not by its identifier.
    expect(actionWords('some_other_tool', s)).toBe('Some other tool');
    expect(actionWords('mcp__files__read_text', s)).toBe('Files: read text');
  });

  it('names a purchase the person allowed, with its total', () => {
    const words = callWords(
      call('complot-browser.request_purchase', {
        item: 'Lamp',
        seller: 'Shop',
        total: '$48.20',
      }),
      s,
    );
    expect(words).toEqual({ name: 'Allowed to pay', target: '$48.20' });
  });

  it('never shows what was typed into a page', () => {
    const words = callWords(call('complot-browser.type', { ref: 'e4', text: 'hunter2' }), s);
    expect(words).toEqual({ name: 'Typed on the page', target: null });
  });

  it('says what is being done while the call runs', () => {
    expect(
      callWords(call('complot-browser.navigate', { url: 'localhost:5173' }, 'running'), s),
    ).toEqual({ name: 'Using the browser', target: 'localhost:5173' });
    // The question itself is on the request under the row.
    expect(callWords(call('complot-person.ask', { question: 'Ready?' }, 'running'), s)).toEqual({
      name: 'Asking you',
      target: null,
      waits: true,
    });
  });

  it('keeps a long target short and on one line', () => {
    const words = callWords(call('complot-person.notify', { text: `A\n${'b'.repeat(300)}` }), s);
    expect(words?.target?.length).toBe(120);
    expect(words?.target).not.toContain('\n');
    expect(words?.target?.endsWith('…')).toBe(true);
  });

  it('has words for a tool it does not know and for an input it cannot read', () => {
    expect(callWords(call('complot-browser.teleport'), s)).toEqual({
      name: 'Using the browser',
      target: null,
    });
    expect(callWords({ name: 'complot-person.ask', status: 'done', detail: null }, s)).toEqual({
      name: 'Asked you',
      target: null,
    });
    expect(
      callWords(
        { name: 'complot-person.ask', status: 'done', detail: { type: 'generic', input: '{' } },
        s,
      ),
    ).toEqual({ name: 'Asked you', target: null });
  });

  it('leaves the words of every other tool to the tool', () => {
    expect(callWords(call('Bash', { command: 'ls' }), s)).toBeNull();
    expect(callWords(call('mcp__notes__search', { query: 'x' }), s)).toBeNull();
  });

  it('names a page by its site', () => {
    expect(siteOf('https://www.example.com/a?b=1')).toBe('example.com');
    expect(siteOf('localhost:5173/x')).toBe('localhost:5173');
    // A named site is its name: the port of a test server is not part of it.
    expect(siteOf('http://shop.test:58937/checkout')).toBe('shop.test');
    expect(siteOf('')).toBeNull();
    expect(siteOf(4)).toBeNull();
  });
});

describe('a step of the app’s own tools, opened', () => {
  const done = (name: string, input: unknown, output: string | null, state = 'done') => ({
    name,
    status: state as 'done' | 'failed',
    detail: { type: 'generic', input: JSON.stringify(input), output },
  });

  it('says what was sent and what came back, in words', () => {
    expect(
      callSaid(
        done('mcp__complot-agents__list_agents', {}, '- Research (Finds and checks facts): free'),
        s,
      ),
    ).toEqual([{ label: 'Came back', text: '- Research (Finds and checks facts): free' }]);
    expect(
      callSaid(
        done('mcp__complot-memory__recall', { query: 'favorite' }, '[a1b2] (fact) Likes 7.'),
        es,
      ),
    ).toEqual([
      { label: 'Enviado', text: 'favorite' },
      { label: 'Recibido', text: 'Likes 7.' },
    ]);
    // What a message said: its reply is on its own card, right under the step.
    expect(
      callSaid(
        done(
          'mcp__complot-agents__send_message',
          { to: 'Research', text: 'High water moved to 07:10.' },
          'Reply from Research:\n\nNoted.',
        ),
        s,
      ),
    ).toEqual([{ label: 'Sent', text: 'High water moved to 07:10.' }]);
    expect(
      callSaid(
        done(
          'complot-agents.assign',
          { agent: 'Research', task: 'Remember that my favorite number is 7.' },
          'Assigned to Research (delegation 4c1f0e9a-2b7d-4f7e-9a51-0d6b2c8e1f3a). The answer arrives as your next message.',
        ),
        s,
      ),
    ).toEqual([{ label: 'Sent', text: 'Remember that my favorite number is 7.' }]);
  });

  it('never shows an identifier, braces or what was typed into a page; else it has nothing', () => {
    expect(callSaid(done('complot-agents.list_agents', {}, '{"agents":[]}'), s)).toEqual([]);
    expect(
      callSaid(done('complot-agents.list_agents', {}, 'see mcp__complot-agents__assign'), s),
    ).toEqual([]);
    expect(callSaid(done('complot-browser.type', { text: 'hunter2' }, 'Typed.'), s)).toEqual([]);
    expect(callSaid(done('complot-agents.delegations', {}, null), s)).toEqual([]);
    expect(callSaid(done('Read', { file_path: 'a.ts' }, 'x'), s)).toEqual([]);
    // Why a call failed, when it reads as words; never when it names an id.
    expect(
      callSaid(
        done(
          'complot-agents.send_message',
          { to: 'Bob', text: 'Hi.' },
          'There is no agent called Bob',
          'failed',
        ),
        s,
      ),
    ).toEqual([
      { label: 'Sent', text: 'Hi.' },
      { label: 'Came back', text: 'There is no agent called Bob' },
    ]);
    expect(
      callSaid(
        done(
          'complot-agents.assign',
          { agent: 'R', task: 'T.' },
          'Refused: paused (delegation 4c1f0e9a-2b7d-4f7e-9a51-0d6b2c8e1f3a)',
          'failed',
        ),
        s,
      ),
    ).toEqual([{ label: 'Sent', text: 'T.' }]);
  });
});

describe('words that reach the roster and the bubbles', () => {
  it('says what a working agent does with its own tools without their names', () => {
    expect(
      activityWords(status({ activity: 'complot-browser.navigate', activityKind: 'browser' }), s),
    ).toBe('Using the browser');
    expect(activityWords(status({ activity: 'navigate', activityKind: 'browser' }), s)).toBe(
      'Using the browser',
    );
    // What a page says the agent does on it: the browser's word, never shown as it is.
    expect(activityWords(status({ activity: 'wait', activityKind: 'browser' }), s)).toBe(
      'Using the browser',
    );
    expect(activityWords(status({ activity: 'scroll', activityKind: 'browser' }), s)).toBe(
      'Using the browser',
    );
    expect(activityWords(status({ activity: 'wait', activityKind: 'command' }), s)).toBe(
      'Running wait',
    );
    expect(activityWords(status({ activity: 'ask', activityKind: 'other' }), s)).toBe('Asking you');
    expect(activityWords(status({ activity: 'remember', activityKind: 'other' }), s)).toBe(
      'Remembering',
    );
    // A coding tool's own words stay as they are.
    expect(activityWords(status({ activity: 'npm test', activityKind: 'command' }), s)).toBe(
      'Running npm test',
    );
    expect(activityWords(status({ activity: 'example.com', activityKind: 'browser' }), s)).toBe(
      'Browsing example.com',
    );
    expect(activityWords(status({ activity: 'ask', activityKind: 'command' }), s)).toBe(
      'Running ask',
    );
  });

  it('never lets a hint repeat what stands beside the character', () => {
    const agent = { role: 'Reads the news' };
    const paused = status({ state: 'paused' });
    const idle = status({ state: 'idle' });
    // A roster row writes the role and the state: its character says nothing.
    expect(hintWords(agent, idle, s, 'en', false)).toBe('');
    // A header writes the role: the hint speaks only when there is a state to say.
    expect(hintWords(agent, idle, s, 'en', 'state')).toBe('');
    expect(hintWords(agent, undefined, s, 'en', 'state')).toBe('');
    expect(hintWords(agent, paused, s, 'en', 'state')).toBe('Paused');
    // A room's member has no name beside it: the hint says whose character it is first.
    expect(hintWords(agent, idle, s, 'en', true, 'Vera')).toBe('Vera');
    expect(hintWords(agent, paused, s, 'en', true, 'Vera')).toBe('Vera · Paused');
    expect(hintWords(agent, paused, s, 'en', false)).toBe('');
  });

  it('gives a character one line to say on hover', () => {
    const agent = { role: 'Reads the news' };
    expect(faceLine(agent, undefined, s, 'en')).toBe('Reads the news');
    expect(faceLine(agent, status({ state: 'idle' }), s, 'en')).toBe('Reads the news');
    expect(faceLine(agent, status({ activity: 'a.ts', activityKind: 'read' }), s, 'en')).toBe(
      'Reading a.ts',
    );
    // One word per state everywhere: the card, the head, the roster and the face say the same.
    expect(faceLine(agent, status({ state: 'waiting' }), s, 'en')).toBe(s.asksAnswer);
    expect(faceLine(agent, status({ state: 'waiting', waitingFor: 'review' }), s, 'en')).toBe(
      'Waits for your review',
    );
    expect(faceLine(agent, status({ state: 'waiting', waitingFor: 'takeOver' }), s, 'en')).toBe(
      s.asksTakeOver,
    );
    expect(faceLine(agent, status({ state: 'paused' }), s, 'en')).toBe('Paused');
    expect(faceLine(agent, status({ state: 'limited' }), s, 'en')).toBe(
      'Sleeping until its plan limit resets',
    );
    const at = new Date(2026, 0, 5, 15, 45).getTime();
    expect(faceLine(agent, status({ state: 'limited', resetsAt: at }), s, 'en')).toMatch(
      /^Sleeping until 3:45 pm$/,
    );
    expect(faceLine(agent, status({ state: 'failed', error: 'The tool quit' }), s, 'en')).toBe(
      'The tool quit',
    );
    expect(faceLine(agent, status({ state: 'failed' }), s, 'en')).toBe('Failed');
    expect(faceLine(agent, status({ state: 'doneUnread' }), s, 'en')).toBe(
      'Finished · new messages',
    );
  });
});

describe('a failed call whose outcome is drawn under it', () => {
  const timed = (name: string, input: unknown, state: 'done' | 'failed' = 'failed') => ({
    ...call(name, input, state),
    startedAt: 1000,
    endedAt: 2000,
  });
  const delegation = (more: Record<string, unknown> = {}) =>
    ({
      d1: {
        id: 'd1',
        state: 'refused',
        fromThreadId: 't1',
        task: 'Write the note',
        createdAt: 1500,
        ...more,
      },
    }) as never;
  const question = (more: Record<string, unknown> = {}) =>
    ({
      q1: { id: 'q1', threadId: 't1', state: 'open', text: 'Which color?', askedAt: 1200, ...more },
    }) as never;
  const assign = timed('complot-agents.assign', { agent: 'Writer', task: 'Write the note' });
  const ask = timed('complot-person.ask', { question: 'Which color?' });

  it('is a task the engine did not hand over', () => {
    expect(outcomeIsDrawn(assign, 't1', delegation(), {})).toBe(true);
  });

  it('is a question that stays open after its wait ended', () => {
    expect(outcomeIsDrawn(ask, 't1', {}, question())).toBe(true);
    expect(outcomeIsDrawn(ask, 't1', {}, question({ state: 'answered' }))).toBe(true);
  });

  it('is nothing else: the row keeps its own "Failed"', () => {
    // A task that was taken and failed later is another fact, said by its own line.
    expect(outcomeIsDrawn(assign, 't1', delegation({ state: 'failed' }), {})).toBe(false);
    // Another conversation, another task, another time.
    expect(outcomeIsDrawn(assign, 't2', delegation(), {})).toBe(false);
    expect(outcomeIsDrawn(assign, 't1', delegation({ task: 'Other' }), {})).toBe(false);
    expect(outcomeIsDrawn(assign, 't1', delegation({ createdAt: 9000 }), {})).toBe(false);
    expect(outcomeIsDrawn(assign, null, delegation(), {})).toBe(false);
    // A question the person will never see again has no card under it.
    expect(outcomeIsDrawn(ask, 't1', {}, question({ state: 'cancelled' }))).toBe(false);
    // A call that did not fail has nothing to replace.
    const fine = timed(
      'complot-agents.assign',
      { agent: 'Writer', task: 'Write the note' },
      'done',
    );
    expect(outcomeIsDrawn(fine, 't1', delegation(), {})).toBe(false);
    // Any other tool.
    const other = timed('complot-memory.remember', { text: 'Write the note' });
    expect(outcomeIsDrawn(other, 't1', delegation(), question())).toBe(false);
  });
});

describe('a call that left its own line under itself', () => {
  const step = (name: string, state: 'running' | 'done' | 'failed' = 'done') =>
    ({ id: `t-${name}`, kind: 'tool', tool: { name, status: state } }) as never;
  const note = (kind: string | null) =>
    ({
      id: `n-${kind}`,
      kind: 'notice',
      notice: { subject: kind === null ? null : { kind } },
    }) as never;
  const text = { id: 'x', kind: 'text' } as never;

  it('is drawn once, as what it left', () => {
    const remembered = [step('complot-memory.remember'), note('memory'), text];
    expect(withoutSaidTwice(remembered)).toEqual([remembered[1], text]);
    const proposed = [text, step('complot-agents.propose_agent'), note('proposal')];
    expect(withoutSaidTwice(proposed)).toEqual([text, proposed[2]]);
    // A task handed over is its event ("Asked Writer · …"), not also a step above it.
    const assigned = [step('complot-agents.assign'), note('delegation'), text];
    expect(withoutSaidTwice(assigned)).toEqual([assigned[1], text]);
    // Refused (the agent was paused or at its limit), the event still stands under it and says so.
    const refused = [step('complot-agents.assign', 'failed'), note('delegation'), text];
    expect(withoutSaidTwice(refused)).toEqual([refused[1], text]);
    // An agent the chief created is its card ("New agent · Scout"), not also "Created an agent".
    const made = [step('complot-agents.create_agent'), note('agentMade'), text];
    expect(withoutSaidTwice(made)).toEqual([made[1], text]);
  });

  it('keeps the step while it runs, when it failed, and when something else follows it', () => {
    const running = [step('complot-memory.remember', 'running'), note('memory')];
    expect(withoutSaidTwice(running)).toBe(running);
    const failed = [step('complot-memory.remember', 'failed'), note('memory')];
    expect(withoutSaidTwice(failed)).toBe(failed);
    const other = [step('complot-memory.remember'), note('proposal')];
    expect(withoutSaidTwice(other)).toBe(other);
    const alone = [step('complot-memory.remember'), text];
    expect(withoutSaidTwice(alone)).toBe(alone);
    const recall = [step('complot-memory.recall'), note('memory')];
    expect(withoutSaidTwice(recall)).toBe(recall);
  });

  it('is a message to another agent: its card, in every state, never a step as well', () => {
    for (const state of ['running', 'done', 'failed'] as const) {
      const sent = [step('mcp__complot-agents__send_message', state), note('message'), text];
      expect(withoutSaidTwice(sent)).toEqual([sent[1], text]);
    }
    const alone = [step('mcp__complot-agents__send_message'), text];
    expect(withoutSaidTwice(alone)).toBe(alone);
  });
});

describe('a request to take over a page, standing', () => {
  const step = (name: string, state: 'running' | 'done' | 'failed' = 'running') =>
    ({ id: `t-${name}-${state}`, kind: 'tool', tool: { name, status: state } }) as never;
  const text = { id: 'x', kind: 'text' } as never;

  it('is drawn once, as its card, not also as the step that is still asking', () => {
    const asking = [text, step('mcp__complot-browser__ask_person')];
    expect(withoutStandingRequest(asking, true)).toEqual([text]);
    const spelled = [step('complot-browser.ask_person'), text];
    expect(withoutStandingRequest(spelled, true)).toEqual([text]);
  });

  it('keeps the step when no card stands, and once the request ended', () => {
    const asking = [text, step('complot-browser.ask_person')];
    expect(withoutStandingRequest(asking, false)).toBe(asking);
    // Handed back or refused: the step is the record of what was asked.
    const ended = [step('complot-browser.ask_person', 'done'), text];
    expect(withoutStandingRequest(ended, true)).toBe(ended);
    const failed = [step('complot-browser.ask_person', 'failed'), text];
    expect(withoutStandingRequest(failed, true)).toBe(failed);
    // Another tool of the browser, or a question to the person, is not that request.
    const other = [step('complot-browser.navigate'), step('complot-person.ask')];
    expect(withoutStandingRequest(other, true)).toBe(other);
  });

  it('asked for before the app was closed, its card stands alone: no step cut short, no "Stopped"', () => {
    const at = (turnId: string, item: object) => ({ turnId, ...item }) as never;
    const said = at('t1', { id: 'x', kind: 'text' });
    const asked = at('t1', {
      id: 'a',
      kind: 'tool',
      tool: { name: 'complot-browser.ask_person', status: 'failed' },
    });
    const stopped = at('t1', { id: 'n', kind: 'notice', notice: { code: 'interrupted' } });
    const end = at('t1', { id: 'e', kind: 'turnEnd' });
    const items = [said, asked, stopped, end];
    expect(withoutLapsedPage(items, true)).toEqual([said]);
    expect(withoutLapsedPage(items, false)).toBe(items);
    // The conversation went on: the record of that turn stays whole.
    const later = [...items, at('t2', { id: 'u', kind: 'user' })];
    expect(withoutLapsedPage(later, true)).toBe(later);
  });
});

describe('a step on a page, while the page itself is in sight or in the person’s hands', () => {
  const step = (name: string, state: 'running' | 'done' = 'running') =>
    ({ id: `t-${name}-${state}`, kind: 'tool', tool: { name, status: state } }) as never;
  const text = { id: 'x', kind: 'text' } as never;

  it('is not drawn while it runs: the pill under the page says it, and nothing counts', () => {
    const running = [text, step('complot-browser.wait'), step('mcp__complot-browser__ask_person')];
    expect(withoutRunningPageSteps(running)).toEqual([text]);
  });

  it('is drawn once it is done, and steps of other tools are left alone', () => {
    const done = [step('complot-browser.wait', 'done'), text];
    expect(withoutRunningPageSteps(done)).toBe(done);
    const other = [step('complot-person.ask'), step('app-fastmail.send_mail'), text];
    expect(withoutRunningPageSteps(other)).toBe(other);
  });
});

describe('a call that waits for the person’s yes', () => {
  const step = (state: 'running' | 'done') =>
    ({
      id: `t-${state}`,
      kind: 'tool',
      tool: { name: 'app-fastmail.send_mail', status: state },
    }) as never;
  const approval = (state: 'pending' | 'allowed') =>
    ({ id: `r-${state}`, kind: 'request', request: { type: 'approval', state } }) as never;
  const text = { id: 'x', kind: 'text' } as never;

  it('is drawn once, as its card, while the card asks', () => {
    expect(withoutAskedStep([text, step('running'), approval('pending')])).toEqual([
      text,
      approval('pending'),
    ]);
  });

  it('is drawn as a step again once answered, and a finished step is never hidden', () => {
    const answered = [step('running'), approval('allowed')];
    expect(withoutAskedStep(answered)).toBe(answered);
    const done = [step('done'), approval('pending')];
    expect(withoutAskedStep(done)).toBe(done);
  });
});

describe('a try that asked the person', () => {
  const tried = (
    output: string,
    status: 'failed' | 'done' = 'failed',
    name = 'mcp__complot-browser__navigate',
  ) =>
    ({
      id: `t-${output.length}-${status}-${name}`,
      kind: 'tool',
      tool: { name, status, detail: { type: 'generic', input: '{}', output } },
    }) as never;
  const text = { id: 'x', kind: 'text' } as never;
  const waiting = 'Waiting for the person: they have not answered "Open shop.test?" yet.';
  const denied = 'The person said no to "Open shop.test?". It was not done.';

  it('is not drawn as a failure: the ask’s card says it, however often the agent tried', () => {
    expect(withoutAskedStep([tried(waiting), tried(waiting), text, tried(denied)])).toEqual([text]);
    // A connected app’s action that was told no, too.
    expect(
      withoutAskedStep([tried(denied, 'failed', 'mcp__complot-mail__send_mail'), text]),
    ).toEqual([text]);
  });

  it('keeps a real failure, a finished step, and another tool’s words', () => {
    const kept = [
      tried('The page did not load'),
      tried(waiting, 'done'),
      tried(waiting, 'failed', 'Bash'),
    ];
    expect(withoutAskedStep(kept)).toBe(kept);
  });
});

describe('a password the agent was stopped from typing', () => {
  const refused = (name: string, status: 'failed' | 'done' | 'running' = 'failed') => ({
    name,
    status,
    detail: { type: 'generic', input: '{}', output: `${NO_CREDENTIALS}` },
  });

  it('is told by the browser’s own answer to type or press', () => {
    expect(refusedCredential(refused('complot-browser.type'))).toBe(true);
    expect(refusedCredential(refused('mcp__complot-browser__press'))).toBe(true);
  });

  it('is never read into another tool, a running call or other words', () => {
    expect(refusedCredential(refused('complot-browser.click'))).toBe(false);
    expect(refusedCredential(refused('other.type'))).toBe(false);
    expect(refusedCredential(refused('complot-browser.type', 'running'))).toBe(false);
    expect(refusedCredential(call('complot-browser.type', {}, 'failed'))).toBe(false);
  });
});

describe('an answer the card already records', () => {
  const text = { id: 'x', kind: 'text' } as never;
  const wake = (said: string) =>
    ({
      id: `u-${said.length}`,
      kind: 'user',
      text: said,
      origin: { kind: 'answer', questionId: 'q1', said: 'Allow' },
    }) as never;
  const purchase = (output: string, status: 'done' | 'failed' = 'done') =>
    ({
      id: `p-${output.length}-${status}`,
      kind: 'tool',
      tool: {
        name: 'mcp__complot-browser__request_purchase',
        status,
        detail: { type: 'generic', input: '{}', output },
      },
    }) as never;

  it('is not said again by a "Your answer" bubble after the settled approval', () => {
    const allowed = wake(`${LATE_ALLOWED} "Open shop.test?". Go on with the work you were doing.`);
    const denied = wake(`${LATE_ANSWERED} "Open shop.test?" was answered. The person said no.`);
    expect(withoutAskedStep([allowed, text, denied])).toEqual([text]);
  });

  it('keeps the answer to a question, which is the person’s own words', () => {
    const answered = [wake('The person answered "Which colour?": Blue'), text];
    expect(withoutAskedStep(answered)).toBe(answered);
  });

  it('is not said again by the purchase step the Allow let through', () => {
    const allowed = purchase(`${PURCHASE_ALLOWED} $48.20 to Northwind. Make the one final action.`);
    expect(withoutAskedStep([allowed, text])).toEqual([text]);
  });

  it('keeps a purchase made without asking: no card records that one', () => {
    const without = [purchase('Spending without asking is on: pay $48.20 to Northwind.'), text];
    expect(withoutAskedStep(without)).toBe(without);
  });
});
