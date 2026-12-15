import { describe, expect, it } from 'vitest';
import type { Item, SessionControl, Thread } from '../../shared/sessions';
import { buildBrief } from './brief';
import { type HandOffSessions, handOff } from './handoff';
import { limitsStrings } from './strings';

const NOW = 1_800_000_000_000;

function thread(patch: Partial<Thread> = {}): Thread {
  return {
    id: 't1',
    scope: { kind: 'project', projectId: 'p1' },
    title: 'Fix the login form',
    titleSource: 'person',
    providerId: 'alpha',
    controls: {},
    cwd: 'C:/work',
    state: 'idle',
    pendingRequestId: null,
    unread: false,
    preview: null,
    queued: [],
    context: null,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    ...patch,
  };
}

const at = (seq: number) => ({ id: `i${seq}`, seq, turnId: 'turn', at: NOW });
const ITEMS: Item[] = [
  { ...at(1), kind: 'user', text: 'Make the login form validate emails', attachments: [] },
  { ...at(2), kind: 'text', text: 'The validation is in place.', streaming: false },
  { ...at(3), kind: 'user', text: 'Now add a test for empty input', attachments: [] },
  { ...at(4), kind: 'text', text: 'Added the test.', streaming: false },
];

const option = (id: string) => ({
  id,
  label: id,
  hint: null,
  group: null,
  risk: 'none' as const,
  unavailable: null,
});

/** The target tool: a model control, and an effort whose values depend on the model. */
function betaControls(values: Readonly<Record<string, string>>): SessionControl[] {
  const model = values['beta-model'] ?? 'swift';
  return [
    {
      id: 'beta-model',
      role: 'model',
      label: 'Model',
      value: model,
      defaultValue: 'swift',
      options: [option('swift'), option('deep')],
      applies: 'nextTurn',
    },
    {
      id: 'beta-effort',
      role: 'effort',
      label: 'Reasoning',
      value: 'low',
      defaultValue: 'low',
      options: model === 'deep' ? [option('low'), option('high')] : [option('low')],
      applies: 'nextTurn',
    },
  ];
}

function fakeSessions(source: Thread = thread()) {
  const created: { providerId: string; controls: Record<string, string>; title: string | null }[] =
    [];
  const sent: { threadId: string; text: string }[] = [];
  const notes: { threadId: string; text: string; subject: unknown }[] = [];
  const sessions: HandOffSessions = {
    thread: ({ id }) => (id === source.id ? source : null),
    items: () => ({ items: ITEMS, hasMore: false }),
    providers: async () =>
      [
        { id: 'alpha', name: 'Alpha Code' },
        { id: 'beta', name: 'Beta' },
      ] as never,
    isReady: (id) => id === 'beta' || id === 'alpha',
    controls: async ({ values }) => betaControls(values),
    createThread: async (input) => {
      created.push({
        providerId: input.providerId,
        controls: { ...input.controls },
        title: input.title,
      });
      return thread({ id: 't2', providerId: input.providerId });
    },
    send: async (params) => {
      sent.push({ threadId: params.threadId, text: params.text });
      return { turnId: null, queuedId: 'q1' } as never;
    },
    note: (threadId, notice) => {
      notes.push({ threadId, text: notice.text, subject: notice.subject });
      return 'n1';
    },
  };
  return { sessions, created, sent, notes };
}

describe('handing a conversation to another tool', () => {
  it('starts the new thread on the model (and effort) picked there, opened with the brief', async () => {
    const fake = fakeSessions();
    const moved: string[] = [];
    const result = await handOff(
      fake.sessions,
      limitsStrings.en,
      {
        threadId: 't1',
        providerId: 'beta',
        model: 'deep',
        effort: 'high',
        reason: 'switch',
      },
      (id) => moved.push(id),
    );
    expect(result).toEqual({ threadId: 't2' });
    expect(fake.created).toEqual([
      {
        providerId: 'beta',
        controls: { 'beta-model': 'deep', 'beta-effort': 'high' },
        title: 'Fix the login form',
      },
    ]);
    const [first] = fake.sent;
    expect(first?.threadId).toBe('t2');
    expect(first?.text).toContain('This conversation continues here from Alpha Code');
    expect(first?.text).toContain('## The last request\n\nNow add a test for empty input');
    expect(first?.text).toContain('Added the test.');
    expect(first?.text).toContain('then wait for my next message');
    expect(moved).toEqual(['t1']);
    expect(fake.notes).toEqual([
      {
        threadId: 't1',
        text: 'Handed off to Beta in a new thread',
        subject: { kind: 'thread', id: 't2' },
      },
    ]);
  });

  it('leaves out an effort the picked model does not offer, and keeps the model', async () => {
    const fake = fakeSessions();
    await handOff(
      fake.sessions,
      limitsStrings.en,
      { threadId: 't1', providerId: 'beta', model: 'swift', effort: 'high', reason: 'switch' },
      () => undefined,
    );
    expect(fake.created[0]?.controls).toEqual({ 'beta-model': 'swift' });
  });

  it('without a model, starts the tool as it starts and says the limit stopped the work', async () => {
    const fake = fakeSessions();
    await handOff(
      fake.sessions,
      limitsStrings.en,
      { threadId: 't1', providerId: 'beta', model: null, effort: null, reason: 'limit' },
      () => undefined,
    );
    expect(fake.created[0]?.controls).toEqual({});
    expect(fake.sent[0]?.text).toContain('which stopped on its plan limit');
    expect(fake.sent[0]?.text).toContain('## What is left');
    expect(fake.sent[0]?.text).not.toContain('wait for my next message');
  });

  it('refuses a model the tool does not offer, before anything is created', async () => {
    const fake = fakeSessions();
    await expect(
      handOff(
        fake.sessions,
        limitsStrings.en,
        { threadId: 't1', providerId: 'beta', model: 'gone', effort: null, reason: 'switch' },
        () => undefined,
      ),
    ).rejects.toMatchObject({ code: 'limits.no_model' });
    expect(fake.created).toEqual([]);
  });

  it("keeps an agent's conversation and the same tool out", async () => {
    const agent = fakeSessions(thread({ scope: { kind: 'agent', agentId: 'a1' } }));
    await expect(
      handOff(
        agent.sessions,
        limitsStrings.en,
        { threadId: 't1', providerId: 'beta', model: null, effort: null, reason: 'switch' },
        () => undefined,
      ),
    ).rejects.toMatchObject({ code: 'limits.agent' });
    const same = fakeSessions();
    await expect(
      handOff(
        same.sessions,
        limitsStrings.en,
        { threadId: 't1', providerId: 'alpha', model: null, effort: null, reason: 'switch' },
        () => undefined,
      ),
    ).rejects.toMatchObject({ code: 'limits.same_tool' });
  });
});

describe('the brief for an agent moved to another tool', () => {
  it('reads as where the conversation stands, with no request to wait', () => {
    const brief = buildBrief({
      thread: thread(),
      items: ITEMS,
      from: 'Alpha Code',
      words: limitsStrings.es,
      reason: 'agent',
    });
    expect(brief).toContain('Hasta ahora esta conversación fue con Alpha Code');
    expect(brief).toContain('## Lo último que se pidió');
    expect(brief).not.toContain('espera mi próximo mensaje');
  });
});
