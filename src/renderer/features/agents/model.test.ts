import { describe, expect, it } from 'vitest';
import type { Agent, AgentStatus, AttentionItem } from '../../../shared/agents';
import type { Item, ItemOp, ProviderStatus } from '../../../shared/sessions';
import type { TimelineRow } from '../thread';
import {
  applyOps,
  authorOf,
  detailSections,
  faceStateOf,
  firstSentence,
  forAgents,
  isSilent,
  lastActivity,
  latestConversation,
  placeRow,
  RUN_GAP_MS,
  reorderPinned,
  retryOf,
  rosterGroups,
  suggestionsFor,
  TIME_GAP_MS,
  verbOf,
  waitsByAgent,
  withoutMovedQuestions,
  withProjectFolder,
} from './model';
import { answeredMessages, reportedFailures } from './room-context';

const agent = (id: string, more: Partial<Agent> = {}): Agent =>
  ({
    id,
    name: id,
    role: '',
    pinned: false,
    order: 0,
    createdAt: 0,
    instructions: '',
    folders: [],
    ...more,
  }) as unknown as Agent;

const status = (state: AgentStatus['state'], more: Partial<AgentStatus> = {}): AgentStatus =>
  ({
    state,
    waitingFor: null,
    threadId: null,
    questionId: null,
    ...more,
  }) as unknown as AgentStatus;

const NOON = new Date(2026, 0, 5, 12, 0, 0).getTime();

const user = (at: number, origin: unknown = null): TimelineRow =>
  ({ kind: 'user', item: { id: `u${at}`, at, text: 'hi', origin } }) as unknown as TimelineRow;
const text = (at: number): TimelineRow =>
  ({ kind: 'text', item: { id: `t${at}`, at, text: 'hello' } }) as unknown as TimelineRow;
const footer = (at: number, state: string): TimelineRow =>
  ({
    kind: 'footer',
    item: { id: `f${at}`, at, summary: { status: state } },
  }) as unknown as TimelineRow;

describe('the face and the verb', () => {
  it('shows one state of the character per state of the agent', () => {
    expect(faceStateOf(undefined)).toBe('idle');
    expect(faceStateOf(status('idle'))).toBe('idle');
    expect(faceStateOf(status('working'))).toBe('working');
    expect(faceStateOf(status('working', { activityKind: 'command' }))).toBe('working');
    expect(faceStateOf(status('working', { activityKind: 'thinking' }))).toBe('thinking');
    expect(faceStateOf(status('working', { activityKind: 'browser' }))).toBe('browsing');
    // An open page is not work in it.
    expect(faceStateOf(status('working', { browserInUse: true }))).toBe('working');
    expect(faceStateOf(status('waiting'))).toBe('waiting');
    expect(faceStateOf(status('doneUnread'))).toBe('done');
    expect(faceStateOf(status('failed'))).toBe('failed');
    expect(faceStateOf(status('paused'))).toBe('asleep');
    expect(faceStateOf(status('limited'))).toBe('limited');
  });

  it('names what the person is asked to do only while the agent waits', () => {
    expect(verbOf(undefined)).toBeNull();
    expect(verbOf(status('working'))).toBeNull();
    expect(verbOf(status('waiting'))).toBe('answer');
    expect(verbOf(status('waiting', { waitingFor: 'takeOver' }))).toBe('takeOver');
    expect(verbOf(status('waiting', { waitingFor: 'review' }))).toBe('review');
  });
});

describe('the roster', () => {
  const agents = [
    agent('ada', { order: 0, pinned: true }),
    agent('bo', { order: 1 }),
    agent('cy', { order: 2 }),
    agent('di', { order: 3, pinned: true }),
    agent('ed', { order: 4, role: 'reads the web' }),
  ];
  const at: Record<string, number> = { ada: 5, bo: 10, cy: 30, di: 1, ed: 20 };
  const activity = (a: Agent): number => at[a.id] ?? 0;

  it('groups by who needs the person, then pinned in their order, then the rest by recent activity', () => {
    const groups = rosterGroups(
      agents,
      { cy: status('waiting'), ada: status('working') },
      activity,
      '',
    );
    expect(groups.needsYou.map((a) => a.id)).toEqual(['cy']);
    expect(groups.pinned.map((a) => a.id)).toEqual(['ada', 'di']);
    expect(groups.rest.map((a) => a.id)).toEqual(['ed', 'bo']);
  });

  it('puts a pinned agent that waits under Needs you, the longest wait first', () => {
    const groups = rosterGroups(
      agents,
      { di: status('waiting'), cy: status('waiting') },
      activity,
      '',
    );
    expect(groups.needsYou.map((a) => a.id)).toEqual(['di', 'cy']);
    expect(groups.pinned.map((a) => a.id)).toEqual(['ada']);
  });

  it('puts under Needs you every agent with something in the list of what waits, not only one asking', () => {
    // bo offered a routine, cy asks a question, di is paused with a request open: all three
    // wait for the person, as the chief's list says.
    const groups = rosterGroups(
      agents,
      { cy: status('waiting'), di: status('paused') },
      activity,
      '',
      new Set(['bo', 'cy', 'di']),
    );
    expect(groups.needsYou.map((a) => a.id)).toEqual(['di', 'bo', 'cy']);
    expect(groups.pinned.map((a) => a.id)).toEqual(['ada']);
    expect(groups.rest.map((a) => a.id)).toEqual(['ed']);
  });

  it('keeps for each agent the oldest thing that waits for the person', () => {
    const item = (key: string, agentId: string, since: number): AttentionItem => ({
      key,
      kind: 'proposal',
      agentId,
      threadId: null,
      itemId: null,
      subjectId: key,
      since,
      text: key,
    });
    const waits = waitsByAgent([item('a', 'bo', 1), item('b', 'cy', 2), item('c', 'bo', 3)]);
    expect([...waits.keys()]).toEqual(['bo', 'cy']);
    expect(waits.get('bo')?.key).toBe('a');
  });

  it('searches names and roles, every word', () => {
    expect(rosterGroups(agents, {}, activity, 'WEB').rest.map((a) => a.id)).toEqual(['ed']);
    expect(rosterGroups(agents, {}, activity, 'ed web').rest.map((a) => a.id)).toEqual(['ed']);
    const none = rosterGroups(agents, {}, activity, 'ed nothing');
    expect([...none.needsYou, ...none.pinned, ...none.rest]).toEqual([]);
  });

  it('takes the newest conversation as the last activity', () => {
    const a = agent('ada', { createdAt: 7 });
    expect(lastActivity(a, undefined)).toBe(7);
    const conversations = [{ thread: { updatedAt: 3 } }, { thread: { updatedAt: 42 } }];
    expect(lastActivity(a, conversations as never)).toBe(42);
  });

  it('takes the conversation that moved last for the roster, archived ones left out', () => {
    const entry = (
      id: string,
      updatedAt: number,
      main = false,
      archivedAt: number | null = null,
    ) => ({
      main,
      roomId: null,
      routineId: null,
      thread: { id, updatedAt, archivedAt },
    });
    // A side conversation stopped after the main one finished: the roster speaks of the stop.
    const list = [entry('main', 5, true), entry('side', 9), entry('gone', 20, false, 21)];
    expect(latestConversation(list as never)?.thread.id).toBe('side');
    expect(latestConversation([entry('main', 5, true)] as never)?.thread.id).toBe('main');
    expect(latestConversation([] as never)).toBeNull();
  });

  it('moves an agent among the pinned ones and keeps the others behind', () => {
    expect(reorderPinned(agents, 'di', 'ada')).toEqual(['di', 'ada', 'bo', 'cy', 'ed']);
    expect(reorderPinned(agents, 'ada', null)).toEqual(['di', 'ada', 'bo', 'cy', 'ed']);
    // Dropping an agent that was not pinned puts it among the pinned ones.
    expect(reorderPinned(agents, 'cy', 'di')).toEqual(['ada', 'cy', 'di', 'bo', 'ed']);
  });
});

describe('bubbles', () => {
  it('knows whose a row is', () => {
    expect(authorOf(user(NOON))).toBe('person');
    expect(authorOf(user(NOON, { kind: 'routine', routineId: 'r', name: 'n' }))).toBe('routine');
    expect(authorOf(user(NOON, { kind: 'agent', agentId: 'a' }))).toBe('peer');
    const room = { kind: 'room', roomId: 'r', room: 'Launch', messageId: null, said: 'hi' };
    expect(authorOf(user(NOON, { ...room, agentId: 'a', name: 'Lead' }))).toBe('peer');
    expect(authorOf(user(NOON, { ...room, agentId: null, name: null }))).toBe('person');
    expect(authorOf(user(NOON, { kind: 'answer', questionId: 'q', said: 'Blue' }))).toBe('person');
    expect(authorOf(user(NOON, { kind: 'briefing', briefingId: 'b', routineId: null }))).toBe(
      'none',
    );
    expect(authorOf(user(NOON, { kind: 'greeting' }))).toBe('none');
    expect(authorOf(text(NOON))).toBe('agent');
    expect(authorOf(footer(NOON, 'completed'))).toBe('none');
    const notice = (subject: unknown): TimelineRow =>
      ({
        kind: 'notice',
        item: { id: 'n', at: NOON, notice: { subject } },
      }) as unknown as TimelineRow;
    // What the agent did belongs to its run; a warning belongs to nobody.
    expect(authorOf(notice({ kind: 'memory', id: 'm' }))).toBe('agent');
    expect(authorOf(notice(null))).toBe('none');
    // Lines that came together (a notification, then a routine's end) stay in the agent's run.
    const notices = (...subjects: unknown[]): TimelineRow =>
      ({
        kind: 'notices',
        items: subjects.map((subject, index) => ({
          id: `n${index}`,
          at: NOON,
          notice: { subject },
        })),
      }) as unknown as TimelineRow;
    expect(authorOf(notices({ kind: 'notified', id: 'c' }, { kind: 'routine', id: 'r' }))).toBe(
      'agent',
    );
    expect(authorOf(notices({ kind: 'memory', id: 'm' }, null))).toBe('none');
    expect(
      authorOf({ kind: 'request', item: { id: 'r', at: NOON } } as unknown as TimelineRow),
    ).toBe('agent');
  });

  it('opens a conversation with the day', () => {
    const place = placeRow(user(NOON), null, text(NOON + 1000));
    expect(place.separator).toBe('day');
    expect(place.startsRun).toBe(true);
    expect(place.endsRun).toBe(true);
  });

  it('joins messages of one author that are close, and parts them after a while', () => {
    const first = text(NOON);
    const second = text(NOON + 60_000);
    const late = text(NOON + 60_000 + RUN_GAP_MS + 1);
    expect(placeRow(first, user(NOON - 1000), second)).toMatchObject({
      startsRun: true,
      endsRun: false,
      separator: null,
    });
    expect(placeRow(second, first, late)).toMatchObject({ startsRun: false, endsRun: true });
    expect(placeRow(late, second, null)).toMatchObject({ startsRun: true, endsRun: true });
  });

  it('says the time again after a long silence and the day when it changes', () => {
    const before = text(NOON);
    expect(placeRow(text(NOON + TIME_GAP_MS + 1), before, null).separator).toBe('time');
    expect(placeRow(text(NOON + TIME_GAP_MS), before, null).separator).toBeNull();
    const nextDay = NOON + 24 * 3600_000;
    const place = placeRow(text(nextDay), before, null);
    expect(place.separator).toBe('day');
    expect(place.startsRun).toBe(true);
  });

  it('never joins a run across midnight', () => {
    const late = new Date(2026, 0, 5, 23, 59, 0).getTime();
    const early = late + 2 * 60_000;
    expect(placeRow(text(late), null, text(early)).endsRun).toBe(true);
  });

  it('draws nothing for the footer of a turn that completed', () => {
    expect(isSilent(footer(NOON, 'completed'))).toBe(true);
    expect(isSilent(footer(NOON, 'failed'))).toBe(false);
    expect(isSilent(text(NOON))).toBe(false);
    expect(placeRow(footer(NOON, 'completed'), null, null).separator).toBeNull();
  });
});

describe('item changes', () => {
  const item = (id: string, seq: number, body = ''): Item =>
    ({ id, seq, kind: 'text', text: body, at: seq }) as unknown as Item;
  const put = (op: 'add' | 'replace', value: Item): ItemOp =>
    ({ op, item: value }) as unknown as ItemOp;
  const append = (id: string, more: string): ItemOp =>
    ({ op: 'append', id, text: more }) as unknown as ItemOp;

  it('returns the same list when nothing changes', () => {
    const items = [item('a', 1, 'x')];
    expect(applyOps(items, [append('missing', 'y')])).toBe(items);
  });

  it('adds in order of sequence, replaces in place and appends text', () => {
    const items = [item('a', 1, 'one'), item('c', 3, 'three')];
    const next = applyOps(items, [
      put('add', item('b', 2, 'two')),
      append('c', '!'),
      put('replace', item('a', 1, 'uno')),
    ]);
    expect(next.map((i) => [i.id, (i as { text: string }).text])).toEqual([
      ['a', 'uno'],
      ['b', 'two'],
      ['c', 'three!'],
    ]);
    expect(items.map((i) => i.id)).toEqual(['a', 'c']);
  });

  it('ignores a change to an item of a page that is not loaded', () => {
    const items = [item('m', 10, 'ten')];
    expect(applyOps(items, [put('replace', item('old', 2, 'two'))])).toBe(items);
  });

  it('drops once what an item read while streaming already had', () => {
    const items = [item('a', 1, 'Hello wor')];
    const guarded = new Set(['a']);
    const next = applyOps(items, [append('a', 'world'), append('a', 'world')], guarded);
    expect((next[0] as { text: string }).text).toBe('Hello worldworld');
    const again = applyOps(
      [item('a', 1, 'Hello wor')],
      [append('a', 'wor'), append('a', 'ld')],
      new Set(['a']),
    );
    expect((again[0] as { text: string }).text).toBe('Hello world');
  });
});

describe('suggestions for an empty conversation', () => {
  it('cuts the first sentence of the instructions at a word', () => {
    expect(firstSentence('Watch the builds. Tell me when one fails.')).toBe('Watch the builds');
    expect(firstSentence('  \n')).toBe('');
    const long = firstSentence(`${'word '.repeat(30)}end.`);
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(73);
    expect(long.includes('  ')).toBe(false);
  });

  it('offers at most three, from what the agent was told and can really use', () => {
    const helper = agent('ada', {
      instructions: 'Keep my notes.',
      folders: [{ path: 'C:\\work\\site' }] as never,
    });
    expect(suggestionsFor(helper, () => true)).toEqual([
      { kind: 'instructions', subject: 'Keep my notes' },
      { kind: 'folder', subject: 'site' },
      { kind: 'routine', subject: '' },
    ]);
    expect(suggestionsFor(agent('bo'), (tool) => tool === 'memory')).toEqual([
      { kind: 'memory', subject: '' },
      { kind: 'abilities', subject: '' },
    ]);
  });
});

describe('the tools an agent is offered', () => {
  const tool = (id: string, more: Partial<ProviderStatus>): ProviderStatus =>
    ({
      id,
      name: id,
      state: 'ready',
      reason: null,
      version: '1',
      path: null,
      account: null,
      capabilities: ['instructions', 'tools'],
      missing: {},
      ...more,
    }) as ProviderStatus;

  it('offers a tool that takes both, and says why one that does not is not offered', () => {
    const [both, neither, signedOut] = forAgents([
      tool('a', {}),
      tool('b', {
        capabilities: [],
        missing: { instructions: 'B reads instructions only from its own rule files' },
      }),
      tool('c', { state: 'signedOut', reason: 'Sign in', capabilities: [] }),
    ]);
    expect(both).toMatchObject({ state: 'ready', reason: null });
    expect(neither).toMatchObject({
      state: 'unsupported',
      reason: 'B reads instructions only from its own rule files',
    });
    // A tool that is not ready keeps its own reason.
    expect(signedOut).toMatchObject({ state: 'signedOut', reason: 'Sign in' });
  });

  it("says the tools' reason when only the app's tools are missing", () => {
    const [onlyText] = forAgents([
      tool('d', { capabilities: ['instructions'], missing: { tools: 'D takes no tool servers' } }),
    ]);
    expect(onlyText).toMatchObject({ state: 'unsupported', reason: 'D takes no tool servers' });
  });

  it("says the tools' reason first when a tool lacks both", () => {
    const [both] = forAgents([
      tool('e', {
        capabilities: [],
        missing: {
          instructions: 'E reads instructions only from rule files',
          tools: "E refuses calls to the app's tools",
        },
      }),
    ]);
    expect(both).toMatchObject({
      state: 'unsupported',
      reason: "E refuses calls to the app's tools",
    });
  });
});

describe('a question that outlived its request', () => {
  const request = (state: 'pending' | 'answered' | 'cancelled', more: object = {}): Item =>
    ({
      id: 'r1',
      kind: 'request',
      at: 1000,
      request: { type: 'question', title: 'Which color?', state },
      ...more,
    }) as unknown as Item;
  const other = { id: 't1', kind: 'text', at: 900 } as unknown as Item;
  const question = (more: object = {}) =>
    ({
      q1: { id: 'q1', threadId: 'th', text: 'Which color?', state: 'open', askedAt: 1000, ...more },
    }) as never;

  it('is drawn once, as its card: the closed request is left out', () => {
    const items = [other, request('cancelled')];
    expect(withoutMovedQuestions(items, question(), 'th')).toEqual([other]);
    // Answered or dismissed since: its card says so.
    expect(withoutMovedQuestions(items, question({ state: 'answered' }), 'th')).toEqual([other]);
  });

  it('keeps every other request, and the same list when nothing moved', () => {
    // Stopped with its turn: there is no card, the line is the only record.
    const stopped = [other, request('cancelled')];
    expect(withoutMovedQuestions(stopped, question({ state: 'cancelled' }), 'th')).toBe(stopped);
    // Still pending, or answered in place.
    const pending = [request('pending')];
    expect(withoutMovedQuestions(pending, question({ state: 'waiting' }), 'th')).toBe(pending);
    const answered = [request('answered')];
    expect(withoutMovedQuestions(answered, question({ state: 'answered' }), 'th')).toBe(answered);
    // Another conversation, another question, another time, an approval.
    const closed = [request('cancelled')];
    expect(withoutMovedQuestions(closed, question(), 'other')).toBe(closed);
    expect(withoutMovedQuestions(closed, question({ text: 'Which size?' }), 'th')).toBe(closed);
    expect(withoutMovedQuestions(closed, question({ askedAt: 90_000 }), 'th')).toBe(closed);
    expect(withoutMovedQuestions(closed, {}, 'th')).toBe(closed);
    expect(withoutMovedQuestions(closed, question(), null)).toBe(closed);
    const approval = [
      request('cancelled', {
        request: { type: 'approval', title: 'Which color?', state: 'cancelled' },
      }),
    ];
    expect(withoutMovedQuestions(approval, question(), 'th')).toBe(approval);
  });
});

describe('a task whose failure came back as a message', () => {
  const message = (about: object | null, kind = 'agent') =>
    ({ id: 'm', kind: 'user', origin: { kind, about } }) as never;

  it('is known to its event, so the reason is read once', () => {
    const items = [
      message({ kind: 'delegation', id: 'd1', direction: 'task' }),
      message({ kind: 'delegation', id: 'd2', direction: 'failure' }),
      message({ kind: 'delegation', id: 'd2', direction: 'failure' }),
      message({ kind: 'delegation', id: 'd3', direction: 'answer' }),
      message({ kind: 'message', id: 'd4', direction: 'failure' }),
      message(null),
      message({ kind: 'delegation', id: 'd5', direction: 'failure' }, 'room'),
      { id: 't', kind: 'text' } as never,
    ];
    expect(reportedFailures(items)).toEqual(['d2']);
  });

  it('knows the messages whose reply came back as a message, so the reply is read once', () => {
    const items = [
      message({ kind: 'message', id: 'm1', direction: 'message' }),
      message({ kind: 'message', id: 'm2', direction: 'reply' }),
      message({ kind: 'message', id: 'm3', direction: 'failure' }),
      message({ kind: 'message', id: 'm2', direction: 'reply' }),
      message({ kind: 'delegation', id: 'd1', direction: 'failure' }),
      message({ kind: 'message', id: 'm4', direction: 'reply' }, 'room'),
    ];
    expect(answeredMessages(items)).toEqual(['m2', 'm3']);
  });
});

describe('a turn that stopped offers to send the same message again', () => {
  const said = (turnId: string, text: string, origin: unknown = null): Item =>
    ({ id: `u-${turnId}`, kind: 'user', turnId, text, origin, attachments: [] }) as never;
  const ended = (turnId: string, status: string): Item =>
    ({ id: `e-${turnId}`, kind: 'turnEnd', turnId, summary: { status } }) as never;
  const answer = (turnId: string): Item =>
    ({ id: `t-${turnId}`, kind: 'text', turnId, text: 'Working on it.' }) as never;

  it('when the last turn failed or was stopped, with the words the person wrote', () => {
    const failed = [
      said('t1', 'Hello'),
      ended('t1', 'completed'),
      said('t2', 'Find the three sources'),
      answer('t2'),
      ended('t2', 'failed'),
    ];
    expect(retryOf(failed)).toEqual({ turnId: 't2', text: 'Find the three sources' });
    const stopped = [said('t1', 'Summarise the notes'), ended('t1', 'interrupted')];
    expect(retryOf(stopped)).toEqual({ turnId: 't1', text: 'Summarise the notes' });
  });

  it('never for a turn that went well, nor once another message went out after it', () => {
    expect(retryOf([])).toBeNull();
    expect(retryOf([said('t1', 'Hello'), answer('t1'), ended('t1', 'completed')])).toBeNull();
    expect(retryOf([said('t1', 'Hello'), ended('t1', 'failed'), said('t2', 'Again')])).toBeNull();
  });

  it('never for words the person did not write: a routine, another agent, a room, an answer, the greeting', () => {
    const origins = [
      { kind: 'routine', routineId: 'r', name: 'Morning' },
      { kind: 'agent', agentId: 'a', name: 'Vera' },
      {
        kind: 'room',
        roomId: 'r',
        room: 'Launch',
        messageId: null,
        agentId: null,
        name: null,
        said: 'Hi',
      },
      { kind: 'answer', questionId: 'q', said: 'Blue' },
      { kind: 'briefing', briefingId: 'b', routineId: null },
      { kind: 'greeting' },
    ];
    for (const origin of origins) {
      expect(
        retryOf([said('t1', 'Wrapped words', origin), ended('t1', 'failed')]),
        origin.kind,
      ).toBeNull();
    }
  });

  it('never for a message with no words', () => {
    expect(retryOf([said('t1', '  '), ended('t1', 'failed')])).toBeNull();
  });
});

describe("an agent's details", () => {
  const tools = (browser: boolean, apps = true) =>
    agent('a', {
      tools: { browser, memory: true, routines: true, agents: true, apps },
    } as Partial<Agent>);

  it('hold its browser settings only while it may use its browser', () => {
    expect(detailSections(tools(true))).toEqual([
      'about',
      'model',
      'permission',
      'memory',
      'routines',
      'watches',
      'computer',
      'tools',
      'danger',
    ]);
    expect(detailSections(tools(false))).toEqual([
      'about',
      'model',
      'permission',
      'memory',
      'routines',
      'watches',
      'tools',
      'danger',
    ]);
  });

  it('hold its watches only while it may use apps or its browser', () => {
    expect(detailSections(tools(false, false))).not.toContain('watches');
    expect(detailSections(tools(true, false))).toContain('watches');
    expect(detailSections(tools(false, true))).toContain('watches');
  });
});

describe('a project folder chosen for an agent', () => {
  const project = { id: 'p1', path: 'C:/work/site' };

  it('is added to the folders it may use, with the project it came from', () => {
    const before = [{ path: 'C:/work/docs', projectId: 'p0' }];
    expect(withProjectFolder(before, project)).toEqual([
      { path: 'C:/work/docs', projectId: 'p0' },
      { path: 'C:/work/site', projectId: 'p1' },
    ]);
  });

  it('changes nothing when the agent already may use that folder', () => {
    expect(withProjectFolder([{ path: 'c:\\Work\\Site\\', projectId: null }], project)).toBeNull();
  });
});
