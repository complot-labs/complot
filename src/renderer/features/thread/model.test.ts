import { describe, expect, it } from 'vitest';
import type { Item, PersonRequest, ToolCall } from '../../../shared/sessions';
import { buildRows, gapBefore, shareRows, type TimelineRow } from './model';

let seq = 0;
const base = (id: string, turnId: string | null) => ({ id, seq: seq++, turnId, at: 1000 + seq });

const user = (id: string, turnId: string, text = 'hello'): Item => ({
  ...base(id, turnId),
  kind: 'user',
  text,
  attachments: [],
});
const text = (id: string, turnId: string, body = 'An answer.', streaming = false): Item => ({
  ...base(id, turnId),
  kind: 'text',
  text: body,
  streaming,
});
const reasoning = (id: string, turnId: string, streaming = false): Item => ({
  ...base(id, turnId),
  kind: 'reasoning',
  text: 'Thinking about it.',
  streaming,
  durationMs: streaming ? null : 1200,
});
const tool = (id: string, turnId: string, call: Partial<ToolCall> = {}): Item => ({
  ...base(id, turnId),
  kind: 'tool',
  tool: {
    name: 'Read',
    category: 'read',
    title: 'src/greet.ts',
    status: 'done',
    detail: { type: 'read', path: 'src/greet.ts' },
    startedAt: 1000,
    endedAt: 1400,
    parentItemId: null,
    ...call,
  },
});
const request = (id: string, turnId: string, patch: Partial<PersonRequest> = {}): Item => ({
  ...base(id, turnId),
  kind: 'request',
  request: {
    id,
    type: 'approval',
    title: 'Run git status?',
    detail: null,
    questions: [],
    choices: [
      { id: 'allow', label: 'Allow', role: 'allow' },
      { id: 'deny', label: 'Deny', role: 'deny' },
    ],
    state: 'pending',
    answeredWith: null,
    ...patch,
  },
});
const notice = (
  id: string,
  turnId: string | null,
  code = 'note',
  level: 'info' | 'warn' | 'error' = 'warn',
): Item => ({
  ...base(id, turnId),
  kind: 'notice',
  notice: { level, code, text: `Notice ${id}`, resetsAt: null, action: null },
});
const end = (
  id: string,
  turnId: string,
  status: 'completed' | 'interrupted' | 'failed' = 'completed',
): Item => ({
  ...base(id, turnId),
  kind: 'turnEnd',
  summary: {
    status,
    durationMs: 4000,
    model: 'Demo Swift',
    filesChanged: 1,
    added: 1,
    removed: 1,
    error: status === 'failed' ? 'The tool stopped.' : null,
  },
});

const kinds = (rows: readonly TimelineRow[]): string[] => rows.map((row) => row.kind);

describe('buildRows', () => {
  it('groups consecutive work between pieces of answer text', () => {
    const rows = buildRows(
      [
        user('u', 't'),
        reasoning('r', 't'),
        tool('a', 't'),
        tool('b', 't'),
        text('x', 't'),
        tool('c', 't'),
        text('y', 't'),
        end('e', 't'),
      ],
      { running: false },
    );
    expect(kinds(rows)).toEqual(['user', 'work', 'text', 'work', 'text', 'footer']);
    const first = rows[1] as Extract<TimelineRow, { kind: 'work' }>;
    expect(first.nodes.map((node) => node.item.id)).toEqual(['r', 'a', 'b']);
    expect(first.live).toBe(false);
    const footer = rows[5] as Extract<TimelineRow, { kind: 'footer' }>;
    expect(footer.texts.map((item) => item.id)).toEqual(['x', 'y']);
  });

  it("hangs a sub-agent's calls under the call that started it", () => {
    const rows = buildRows(
      [
        user('u', 't'),
        tool('agent', 't', { name: 'Agent', category: 'agent', title: 'Check the callers' }),
        tool('child', 't', { parentItemId: 'agent' }),
        tool('after', 't'),
      ],
      { running: false },
    );
    const work = rows[1] as Extract<TimelineRow, { kind: 'work' }>;
    expect(work.nodes.map((node) => node.item.id)).toEqual(['agent', 'after']);
    expect(work.nodes[0]?.children.map((node) => node.item.id)).toEqual(['child']);
  });

  it('keeps a pending request as its own row and folds an answered approval into the work', () => {
    const pending = buildRows([user('u', 't'), tool('a', 't'), request('q', 't')], {
      running: true,
    });
    expect(kinds(pending)).toEqual(['user', 'work', 'request']);

    const answered = buildRows(
      [
        user('u', 't'),
        tool('a', 't'),
        request('q', 't', { state: 'answered', answeredWith: 'allow' }),
        tool('b', 't'),
        end('e', 't'),
      ],
      { running: false },
    );
    expect(kinds(answered)).toEqual(['user', 'work', 'footer']);

    const question = buildRows(
      [
        user('u', 't'),
        request('q', 't', { type: 'question', state: 'answered', answeredWith: 'Blue' }),
        text('x', 't'),
      ],
      { running: false },
    );
    expect(kinds(question)).toEqual(['user', 'request', 'text']);
  });

  it('marks the groups of the running turn live and puts the indicator on the running call', () => {
    const rows = buildRows(
      [
        user('u1', 't1'),
        tool('old', 't1'),
        end('e1', 't1'),
        user('u2', 't2'),
        tool('a', 't2'),
        tool('b', 't2', { status: 'running', endedAt: null }),
      ],
      { running: true },
    );
    expect(kinds(rows)).toEqual(['user', 'work', 'footer', 'user', 'work']);
    expect((rows[1] as Extract<TimelineRow, { kind: 'work' }>).live).toBe(false);
    const live = rows[4] as Extract<TimelineRow, { kind: 'work' }>;
    expect(live.live).toBe(true);
    expect(live.activeId).toBe('b');
  });

  it('gives no call the indicator while the turn waits for an answer about it', () => {
    const rows = buildRows(
      [
        user('u', 't'),
        tool('read', 't'),
        tool('asked', 't', { name: 'Bash', status: 'running', endedAt: null }),
        request('q', 't'),
      ],
      { running: true },
    );
    expect(kinds(rows)).toEqual(['user', 'work', 'request']);
    const work = rows[1] as Extract<TimelineRow, { kind: 'work' }>;
    expect(work.live).toBe(true);
    // Nothing runs until the person answers: no indicator, no seconds counted on the call.
    expect(work.activeId).toBeNull();
    // The call asked about is said by its card alone while it waits.
    expect(work.nodes.map((node) => node.item.id)).toEqual(['read']);
  });

  it('draws the call a request asks about once the request is answered', () => {
    const asked = tool('asked', 't', { name: 'Bash', status: 'running', endedAt: null });
    expect(kinds(buildRows([user('u', 't'), asked, request('q', 't')], { running: true }))).toEqual(
      ['user', 'request'],
    );
    const settled = request('q', 't', { state: 'answered', answeredWith: 'allow' });
    const rows = buildRows([user('u', 't'), asked, settled], { running: true });
    expect(kinds(rows)[1]).toBe('work');
  });

  it('adds one working line when the turn runs and nothing on screen shows it', () => {
    expect(kinds(buildRows([user('u', 't')], { running: true }))).toEqual(['user', 'working']);
    expect(kinds(buildRows([user('u', 't'), tool('a', 't')], { running: true }))).toEqual([
      'user',
      'work',
      'working',
    ]);
    // An answer that is streaming is its own sign of life; so is a request that waits.
    expect(
      kinds(buildRows([user('u', 't'), text('x', 't', 'So far', true)], { running: true })),
    ).toEqual(['user', 'text']);
    expect(kinds(buildRows([user('u', 't'), request('q', 't')], { running: true }))).toEqual([
      'user',
      'request',
    ]);
    // Text that has not said anything yet neither breaks the group nor hides the indicator.
    expect(
      kinds(
        buildRows([user('u', 't'), tool('a', 't'), text('x', 't', '', true)], { running: true }),
      ),
    ).toEqual(['user', 'work', 'working']);
    // Idle: no indicator, whatever the items say.
    expect(kinds(buildRows([user('u', 't')], { running: false }))).toEqual(['user']);
  });

  it('lets the newest folded group say the turn works, with no line of its own under it', () => {
    const items = [user('u', 't'), tool('a', 't'), tool('b', 't')];
    const folded = buildRows(items, { running: true, foldWork: true });
    expect(kinds(folded)).toEqual(['user', 'work']);
    const group = folded[1] as Extract<TimelineRow, { kind: 'work' }>;
    expect(group.tail).toBe(true);
    // Text after the steps: they are no longer the newest, and the text shows the turn's life.
    const answered = buildRows([...items, text('x', 't', 'So far', true)], {
      running: true,
      foldWork: true,
    });
    expect((answered[1] as Extract<TimelineRow, { kind: 'work' }>).tail).toBe(false);
    // A turn that ended has no newest group.
    const done = buildRows(items, { running: false, foldWork: true });
    expect((done[1] as Extract<TimelineRow, { kind: 'work' }>).tail).toBe(false);
    // With nothing at all on screen yet, the working line is still there.
    expect(kinds(buildRows([user('u', 't')], { running: true, foldWork: true }))).toEqual([
      'user',
      'working',
    ]);
  });

  it('keeps the line of a folded turn under the answer it writes, where its footer will stand', () => {
    const asked = user('u', 't');
    const items = [asked, tool('a', 't'), text('x', 't', 'So far', true)];
    const rows = buildRows(items, { running: true, foldWork: true });
    expect(kinds(rows)).toEqual(['user', 'work', 'text', 'working']);
    expect(rows.at(-1)).toMatchObject({ writing: true, since: asked.at });
    expect(gapBefore('text', 'working')).toBe(gapBefore('text', 'footer'));
    // Not folded (an agent's room), the words that arrive are the sign.
    expect(kinds(buildRows(items, { running: true }))).toEqual(['user', 'work', 'text']);
  });

  it('counts a running turn from the message that began it, on its newest row alone', () => {
    const first = user('u', 't');
    const items = [first, tool('a', 't'), text('x', 't', 'Now the tests.'), tool('b', 't')];
    const works = buildRows(items, { running: true, foldWork: true }).filter(
      (row) => row.kind === 'work',
    );
    expect(works.map((row) => row.since)).toEqual([null, first.at]);
    const ended = buildRows(items, { running: false, foldWork: true });
    expect(ended.every((row) => row.kind !== 'work' || row.since === null)).toBe(true);
  });

  it('folds a run of notices into one row and never folds one the person must act on', () => {
    const rows = buildRows(
      [
        notice('n1', null),
        notice('n2', null, 'tier', 'info'),
        notice('n3', null, 'sandboxSetup'),
        user('u', 't'),
        notice('limit', 't', 'limitReached', 'error'),
        notice('solo', 't'),
      ],
      { running: false },
    );
    expect(kinds(rows)).toEqual(['notices', 'user', 'notice', 'notice']);
    expect((rows[0] as Extract<TimelineRow, { kind: 'notices' }>).items).toHaveLength(3);
  });

  it('lets the footer say why a turn stopped instead of repeating the notice', () => {
    const rows = buildRows(
      [
        user('u', 't'),
        text('x', 't'),
        notice('n', 't', 'interrupted', 'info'),
        end('e', 't', 'interrupted'),
      ],
      { running: false },
    );
    expect(kinds(rows)).toEqual(['user', 'text', 'footer']);
    expect((rows[2] as Extract<TimelineRow, { kind: 'footer' }>).reason).toBe('Notice n');
    const failed = buildRows(
      [user('u', 't'), notice('n', 't', 'failed', 'error'), end('e', 't', 'failed')],
      {
        running: false,
      },
    );
    expect((failed[1] as Extract<TimelineRow, { kind: 'footer' }>).reason).toBe(
      'The tool stopped.',
    );
  });

  it('does not say "done" of a turn whose last step did not go through', () => {
    const partly = (...items: readonly Item[]): boolean => {
      const rows = buildRows([user('u', 't'), ...items, end('e', 't')], { running: false });
      return (rows.at(-1) as Extract<TimelineRow, { kind: 'footer' }>).partly;
    };
    const failed = tool('a', 't', { status: 'failed' });
    expect(partly(tool('a', 't'), text('x', 't'))).toBe(false);
    expect(partly(text('x', 't'))).toBe(false);
    // Refused, failed, or left to the person to set up.
    expect(partly(tool('a', 't', { status: 'denied' }), text('x', 't'))).toBe(true);
    expect(partly(failed, text('x', 't'))).toBe(true);
    expect(partly(request('q', 't', { state: 'answered', answeredWith: 'deny' }))).toBe(true);
    const setup = notice('n', 't', 'sandboxSetup');
    if (setup.kind !== 'notice') throw new Error('a notice');
    const action = { label: 'Set up', command: 'demo setup' };
    expect(partly({ ...setup, notice: { ...setup.notice, action } }, text('x', 't'))).toBe(true);
    // One that failed on the way and was put right is a turn that went well; so is one with a
    // sub-agent's own failure inside it.
    expect(partly(failed, tool('b', 't'))).toBe(false);
    const inside = tool('c', 't', { status: 'failed', parentItemId: 'b' });
    expect(partly(tool('b', 't', { category: 'agent' }), inside)).toBe(false);
    // Failed and stopped turns have marks of their own.
    const stopped = buildRows([user('u', 't'), failed, end('e', 't', 'interrupted')], {
      running: false,
    });
    expect(stopped.at(-1)).toMatchObject({ kind: 'footer', partly: false });
  });

  it('drops a stored stop reason that only repeats the status, whatever language wrote it', () => {
    const said = (words: string) => {
      const stored = notice('n', 't', 'interrupted', 'info') as Extract<Item, { kind: 'notice' }>;
      const rows = buildRows(
        [
          user('u', 't'),
          { ...stored, notice: { ...stored.notice, text: words } },
          end('e', 't', 'interrupted'),
        ],
        { running: false },
      );
      return (rows.find((row) => row.kind === 'footer') as Extract<TimelineRow, { kind: 'footer' }>)
        .reason;
    };
    // Written in English, read in Spanish (and the other way): the footer's own word, not twice.
    expect(said('Stopped')).toBeNull();
    expect(said('Detenido')).toBeNull();
    expect(said('Complot restarted while this turn was running.')).toBe(
      'Complot restarted while this turn was running.',
    );
  });

  it('tells a call the person stopped from one that failed by itself', () => {
    const work = (items: Item[]) => {
      const row = buildRows(items, { running: false }).find((entry) => entry.kind === 'work');
      return (row as Extract<TimelineRow, { kind: 'work' }>).nodes.map((node) => node.stopped);
    };
    // Closed at the moment the turn was interrupted: stopped. Failed earlier: failed.
    expect(
      work([
        user('u', 't'),
        tool('early', 't', { status: 'failed', endedAt: 2000 }),
        tool('cut', 't', { status: 'failed', endedAt: 9000 }),
        tool('fine', 't', { status: 'done', endedAt: 9000 }),
        { ...end('e', 't', 'interrupted'), at: 9004 },
      ]),
    ).toEqual([undefined, true, undefined]);
    // A turn that failed by itself stops nothing on the person's behalf.
    expect(
      work([
        user('u', 't'),
        tool('cut', 't', { status: 'failed', endedAt: 9000 }),
        { ...end('e', 't', 'failed'), at: 9004 },
      ]),
    ).toEqual([undefined]);
  });
});

describe('what was asked when the app closed', () => {
  const closed = (state: PersonRequest['state'], leftBy?: 'app'): Item[] => [
    user('u', 't'),
    text('x', 't', 'I check the folder first.'),
    tool('a', 't', { status: 'denied', endedAt: 1_000_000 }),
    request('r', 't', { state, callItemId: 'a', ...(leftBy === undefined ? {} : { leftBy }) }),
    { ...end('e', 't', 'interrupted'), at: 1_000_010 } as Item,
  ];

  it('stands as its card, without the step it asks about nor an end under it', () => {
    const rows = buildRows(closed('lapsed'), { running: false });
    expect(rows.map((row) => row.kind)).toEqual(['user', 'text', 'request']);
  });

  it('once settled, it alone says what was asked: the step that never ran is not a step', () => {
    const rows = buildRows(closed('cancelled', 'app'), { running: false });
    expect(rows.map((row) => row.kind)).toEqual(['user', 'text', 'work', 'footer']);
    const work = rows[2];
    expect(work?.kind === 'work' ? work.nodes.map((node) => node.item.id) : null).toEqual(['r']);
  });
});

describe('shareRows', () => {
  it('keeps every row but the one that changed', () => {
    const streaming = text('x', 't2', 'First', true);
    const items: Item[] = [
      user('u1', 't1'),
      tool('a', 't1'),
      text('done', 't1'),
      end('e1', 't1'),
      user('u2', 't2'),
      streaming,
    ];
    const before = buildRows(items, { running: true });
    const grown = [...items.slice(0, -1), { ...streaming, text: 'First words' } as Item];
    const after = shareRows(before, buildRows(grown, { running: true }));
    expect(after).toHaveLength(before.length);
    for (let index = 0; index < after.length - 1; index++) expect(after[index]).toBe(before[index]);
    expect(after.at(-1)).not.toBe(before.at(-1));
  });

  it('gives a group a new identity when the call that carries the indicator changes', () => {
    const first = user('u', 't');
    const a = tool('a', 't', { status: 'running', endedAt: null });
    const done = { ...a, tool: { ...(a as Extract<Item, { kind: 'tool' }>).tool, status: 'done' } };
    const before = buildRows([first, a], { running: true });
    const after = shareRows(before, buildRows([first, done as Item], { running: true }));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });
});

describe('gapBefore', () => {
  it('opens a turn with the widest gap and keeps work tight', () => {
    expect(gapBefore(null, 'user')).toBe(0);
    expect(gapBefore('footer', 'user')).toBe(32);
    expect(gapBefore('user', 'work')).toBe(16);
    expect(gapBefore('text', 'work')).toBe(12);
    expect(gapBefore('text', 'footer')).toBe(8);
  });
});
