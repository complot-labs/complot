import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft } from '../../shared/agents';
import type { Item, MessageOrigin } from '../../shared/sessions';
import {
  answerForModel,
  answerToChief,
  assignedForModel,
  briefingForModel,
  chiefAnsweredForModel,
  ENGINE_PHRASES,
  engineWordsIn,
  failureForModel,
  madeForModel,
  messageForModel,
  newsForModel,
  replyFailedForModel,
  replyForModel,
  resumeForModel,
  roomForModel,
  taskForModel,
} from './framing';
import { type LegacyLookups, legacyOrigin } from './legacy';
import { makeCore, until } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const draft = (name: string, extra: Partial<AgentDraft> = {}): AgentDraft => ({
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
  ...extra,
});
const call = (tool: string, args: unknown) => `call complot-agents.${tool} ${JSON.stringify(args)}`;

const ID = '0b0f6d1e-6a1f-4f8e-9a51-0c2b8d6e4a10';
const MESSAGE_ID = '7d4c9a8e-1b2f-4c3d-8e5f-6a7b8c9d0e1f';
const user = (text: string, origin: MessageOrigin | null, turnId: string | null = 't1') =>
  ({
    kind: 'user',
    id: 'i1',
    seq: 1,
    turnId,
    at: 0,
    text,
    attachments: [],
    origin,
  }) as unknown as Extract<Item, { kind: 'user' }>;
const none: LegacyLookups = {
  delegation: () => null,
  messageId: () => null,
  roomOfThread: () => null,
  roomMessageId: () => null,
  answerOf: () => null,
  briefingOfTurn: () => null,
};
const lead = { kind: 'agent', agentId: 'a-lead', name: 'Lead' } as const;

describe('what is written for a model', () => {
  it('is found in every framing, and never in a sentence a person reads', () => {
    const framings = [
      taskForModel('Draft the note.', 'Lead', ID),
      assignedForModel('Research', ID),
      answerForModel('Research', ID, 'Draft the note.', 'Here it is.'),
      answerToChief('Research', ID, 'Draft the note.', 'Here it is.'),
      resumeForModel('Draft the note.', 'Lead', ID),
      madeForModel('Research'),
      newsForModel([
        {
          kind: 'question',
          agent: 'Research',
          delegationId: ID,
          subject: 'Which tone?',
          options: ['Warm', 'Dry'],
          resetsAt: null,
        },
      ]),
      chiefAnsweredForModel('Lead', 'Which tone?', 'Warm'),
      failureForModel('Research', ID, 'Draft the note.', 'The turn failed'),
      messageForModel('Lead', 'Say hello.'),
      replyForModel('Helper', 'Hello.'),
      replyFailedForModel('Helper', 'failed'),
      roomForModel({
        room: 'Launch',
        members: ['Lead (host)', 'Writer'],
        you: 'Writer',
        earlier: [],
        from: null,
        text: 'Hi all',
      }),
      roomForModel({
        room: 'Launch',
        members: ['Lead (host)', 'Writer'],
        you: 'Writer',
        earlier: [{ who: 'Lead', text: 'Hi' }],
        from: 'Lead',
        text: 'Your turn',
      }),
      briefingForModel('Brief me.', '## Writer'),
    ];
    for (const text of framings) expect(engineWordsIn(text), text).not.toEqual([]);
    // The sentences from the proof screens, as they were drawn as the chief's words.
    for (const text of [
      `complot-agents.assign: Assigned to Research (delegation ${ID}). The answer arrives as your next message, naming this delegation; do not wait or check for it.`,
      'complot-agents.propose_agent: Proposed. The person will see it as a card and decide; nothing is created until they accept.',
      'Assigned to Research (delegation f4a7542a-…). The answer arrives as your next message',
      'mcp__complot-agents__assign',
      'team_status',
    ]) {
      expect(engineWordsIn(text), text).not.toEqual([]);
    }
    for (const text of [
      'I asked Research for the three sources.',
      'I suggested a new agent, Editor.',
      'Scout reached its plan limit · resets tomorrow at 9:00 am',
      'Task from Vera',
      'Answer from Research',
      'Draft the launch note.',
      'Here is a short answer with **bold** text, a list and some code.',
    ]) {
      expect(engineWordsIn(text), text).toEqual([]);
    }
    expect(new Set(ENGINE_PHRASES).size).toBe(ENGINE_PHRASES.length);
  });
});

describe('older messages', () => {
  it('get the origin their text was written with, and keep their text', () => {
    const task = legacyOrigin(
      user(taskForModel('Draft the note.\nTwo lines.', 'Lead', ID), lead),
      'th',
      none,
    );
    expect(task).toEqual({
      ...lead,
      about: { kind: 'delegation', id: ID, direction: 'task' },
      said: 'Draft the note.\nTwo lines.',
    });

    const reply = { id: ID, reply: 'The full answer.', toolError: null } as never;
    const look: LegacyLookups = { ...none, delegation: () => reply };
    const research = { kind: 'agent', agentId: 'a-res', name: 'Research' } as const;
    expect(
      legacyOrigin(user(answerForModel('Research', ID, 'Draft', 'Here.'), research), 'th', look),
    ).toEqual({
      ...research,
      about: { kind: 'delegation', id: ID, direction: 'answer' },
      said: 'The full answer.',
    });
    expect(
      legacyOrigin(
        user(answerForModel('Research', ID, 'Draft', 'Line one\nLine two'), research),
        'th',
        none,
      ),
    ).toMatchObject({ said: 'Line one\nLine two' });
    expect(
      legacyOrigin(
        user(failureForModel('Research', ID, 'Draft', 'The turn failed'), research),
        'th',
        none,
      ),
    ).toEqual({
      ...research,
      about: { kind: 'delegation', id: ID, direction: 'failure' },
      said: null,
    });

    const messages: LegacyLookups = { ...none, messageId: () => MESSAGE_ID };
    expect(legacyOrigin(user(messageForModel('Lead', 'Say hello.'), lead), 'th', messages)).toEqual(
      {
        ...lead,
        about: { kind: 'message', id: MESSAGE_ID, direction: 'message' },
        said: 'Say hello.',
      },
    );
    expect(legacyOrigin(user(replyForModel('Lead', 'Hello back.'), lead), 'th', none)).toEqual({
      ...lead,
      about: { kind: 'message', id: null, direction: 'reply' },
      said: 'Hello back.',
    });
    expect(legacyOrigin(user(replyFailedForModel('Lead', 'failed'), lead), 'th', none)).toEqual({
      ...lead,
      about: { kind: 'message', id: null, direction: 'failure' },
      said: null,
    });

    const rooms: LegacyLookups = {
      ...none,
      roomOfThread: () => 'room-1',
      roomMessageId: (_room, text) => (text === 'Hi all\nsecond line' ? 'm-1' : null),
    };
    const fromPerson = roomForModel({
      room: 'Launch',
      members: ['Lead (host)', 'Writer'],
      you: 'Writer',
      earlier: [{ who: 'Lead', text: 'Earlier\nwith two lines' }],
      from: null,
      text: 'Hi all\nsecond line',
    });
    expect(legacyOrigin(user(fromPerson, null), 'th', rooms)).toEqual({
      kind: 'room',
      roomId: 'room-1',
      room: 'Launch',
      messageId: 'm-1',
      agentId: null,
      name: null,
      said: 'Hi all\nsecond line',
    });
    const mentioned = roomForModel({
      room: 'Launch',
      members: ['Lead (host)', 'Writer'],
      you: 'Writer',
      earlier: [],
      from: 'Lead',
      text: 'Writer, your part',
    });
    expect(legacyOrigin(user(mentioned, lead), 'th', rooms)).toMatchObject({
      kind: 'room',
      agentId: 'a-lead',
      name: 'Lead',
      said: 'Writer, your part',
    });

    const briefings: LegacyLookups = { ...none, briefingOfTurn: () => 'b-1' };
    const request = briefingForModel('Brief me:\nshort, please.', '## Writer\n- Conversation: x');
    expect(legacyOrigin(user(request, null), 'th', briefings)).toEqual({
      kind: 'briefing',
      briefingId: 'b-1',
      routineId: null,
    });
    expect(
      legacyOrigin(
        user(request, { kind: 'routine', routineId: 'r-1', name: 'Daily briefing' }),
        'th',
        none,
      ),
    ).toEqual({ kind: 'briefing', briefingId: '', routineId: 'r-1' });

    for (const greeting of [
      'Hello. Introduce yourself in a sentence or two, then ask me the first thing you need to know to get started.',
      'Hola. Preséntate en una o dos frases y luego pregúntame lo primero que necesitas saber para empezar.',
    ]) {
      expect(legacyOrigin(user(greeting, null), 'th', none)).toEqual({ kind: 'greeting' });
    }

    const answers: LegacyLookups = { ...none, answerOf: () => 'Blue' };
    expect(
      legacyOrigin(
        user('The person replied…', { kind: 'answer', questionId: 'q-1' }),
        'th',
        answers,
      ),
    ).toEqual({ kind: 'answer', questionId: 'q-1', said: 'Blue' });

    // What the person typed stays theirs, even when it quotes the engine's words.
    for (const text of [
      'Hello there',
      'Write a short briefing in three parts: Done, Needs you, Next.',
      'Room "Launch". Members: Lead, Writer. You are Writer.',
    ]) {
      expect(legacyOrigin(user(text, null), 'th', none)).toBeNull();
    }
    // Already marked: left alone.
    expect(
      legacyOrigin(
        user('x', { ...lead, about: { kind: 'delegation', id: ID, direction: 'task' }, said: 'x' }),
        'th',
        none,
      ),
    ).toBeNull();
  });

  it('are marked once, on the first start with origins, from the conversations as stored', async () => {
    const first = await makeCore();
    const { core, sessions, items } = first;
    const writer = await core.create(draft('Writer'));
    const thread = (await core.newConversation(writer.id, null, true)).thread.id;
    // How the engine wrote a task and a greeting before origins carried what they are.
    await sessions.sendAndWait({
      threadId: thread,
      text: taskForModel('Draft it.', 'Lead', ID),
      origin: lead,
    });
    await sessions.sendAndWait({
      threadId: thread,
      text: 'Hello. Introduce yourself in a sentence or two, then ask me the first thing you need to know to get started.',
    });
    await sessions.sendAndWait({ threadId: thread, text: 'A message the person typed.' });
    const before = items(thread).filter((i) => i.kind === 'user');
    core.store.setState('originsMarked', '0');
    await first.close();

    const second = await makeCore({ dir: first.harness.dir });
    cleanup.push(second.dispose);
    const after = second.items(thread).filter((i) => i.kind === 'user');
    expect(after.map((i) => i.text)).toEqual(before.map((i) => i.text));
    expect(after.map((i) => i.origin ?? null)).toEqual([
      { ...lead, about: { kind: 'delegation', id: ID, direction: 'task' }, said: 'Draft it.' },
      { kind: 'greeting' },
      null,
    ]);
    expect(second.core.store.state('originsMarked')).toBe('1');
  });
});

describe('every message the engine writes', () => {
  it('gives the receiver of a message what the sender said, attributed to the sender, never the wrapper', async () => {
    // The path a real tool took: the chief wrote to a specialist with send_message.
    const test = await makeCore({ waitMs: 1 });
    cleanup.push(test.dispose);
    const { core, items, say } = test;
    const research = await core.create(draft('Research', { role: 'finds sources' }));
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Vera' });
    const said = 'Check the second source before noon.';
    await say(chief.id, call('send_message', { to: 'Research', text: said }));
    await until(() => core.messages.list(chief.id, 10)[0]?.state === 'replied', 15_000);
    const received = core.require(research.id).mainThreadId as string;
    const delivered = items(received).flatMap((i) =>
      i.kind === 'user' && i.origin?.kind === 'agent' ? [i] : [],
    );
    expect(delivered).toHaveLength(1);
    const item = delivered[0] as Extract<Item, { kind: 'user' }>;
    // The receiving model gets the wrapper; the person gets the origin.
    expect(item.text).toContain('(another agent here) sends you this');
    expect(engineWordsIn(item.text)).not.toEqual([]);
    expect(item.origin).toEqual({
      kind: 'agent',
      agentId: chief.id,
      name: 'Vera',
      about: { kind: 'message', id: core.messages.list(chief.id, 10)[0]?.id, direction: 'message' },
      said,
    });
    expect(engineWordsIn(said)).toEqual([]);
  }, 30_000);

  it('carries a structured origin, and the agents say nothing written for a model', async () => {
    // The chief that asks first offers its agents on a card.
    const test = await makeCore({ waitMs: 1, settings: { chiefCreates: 'ask' } });
    cleanup.push(test.dispose);
    const { core, sessions, items, say } = test;
    const writer = await core.create(draft('Writer', { role: 'drafts posts' }));
    await core.create(draft('Scout', { role: 'finds sources' }));
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    const settled = (threadId: string) =>
      until(() => {
        const thread = sessions.thread({ id: threadId });
        return thread?.state === 'idle' && thread.queued.length === 0;
      }, 15_000);

    await core.greet(writer.id);
    await say(chief.id, 'hello');
    const chiefThread = core.require(chief.id).mainThreadId as string;
    await say(chief.id, call('assign', { agent: 'Writer', task: 'Draft the launch note.' }));
    await say(chief.id, call('assign', { agent: 'Scout', task: 'fail on purpose' }));
    await say(chief.id, call('assign', { agent: 'Nobody', task: 'Anything.' }));
    await say(
      chief.id,
      call('propose_agent', { name: 'Editor', role: 'checks drafts', instructions: 'Check.' }),
    );
    await until(() => core.delegations.list(null).filter((d) => d.endedAt !== null).length === 3);
    await settled(chiefThread);
    // A slow reply arrives later, as the sender's next message.
    await say(writer.id, `call complot-agents.send_message {"to":"Scout","text":"slow check"}`);
    const writerThread = core.require(writer.id).mainThreadId as string;
    await until(() => core.messages.list(writer.id, 10)[0]?.state === 'replied', 15_000);
    await settled(writerThread);
    const room = core.createRoom({
      name: 'Launch',
      memberIds: [chief.id, writer.id],
      hostId: null,
    });
    await core.postToRoom(room.id, 'Plan the launch', [writer.id], null);
    await until(
      () => core.roomMessages(room.id, 20, null).messages.length >= 2 && !core.roomBusy(room.id),
      15_000,
    );
    const preset = core.briefingPreset({ time: '08:30', timeZone: 'UTC' });
    core.runRoutine(preset.id);
    // The facts name a task that failed on purpose, so the demo may fail the briefing too: either way it ends.
    await until(() => {
      const made = core.listBriefings(1)[0];
      return made !== undefined && made.state !== 'writing';
    }, 15_000);

    const all: Item[] = [];
    for (const agent of core.list()) {
      for (const archived of [false, true]) {
        for (const thread of sessions.threads({
          scope: { kind: 'agent', agentId: agent.id },
          archived,
        })) {
          all.push(...items(thread.id));
        }
      }
    }
    const kinds = new Set<string>();
    for (const item of all) {
      if (item.kind === 'text') {
        // An agent's bubble (and so its conversation's preview line) never repeats the engine.
        expect(engineWordsIn(item.text), item.text).toEqual([]);
      }
      if (item.kind !== 'user') continue;
      const origin = item.origin ?? null;
      // The person's own words (here, the test's scripts for the demo tool).
      if (origin === null) continue;
      const about = origin.kind === 'agent' ? (origin.about ?? null) : null;
      kinds.add(about === null ? origin.kind : `${about.kind}:${about.direction}`);
      if (origin.kind === 'agent') expect(about, item.text).not.toBeNull();
      const said =
        origin.kind === 'agent' || origin.kind === 'answer' || origin.kind === 'room'
          ? (origin.said ?? '')
          : '';
      expect(engineWordsIn(said), said).toEqual([]);
    }
    expect([...kinds].sort()).toEqual(
      [
        'briefing',
        'delegation:answer',
        'delegation:failure',
        'delegation:task',
        'greeting',
        'message:message',
        'message:reply',
        'room',
      ].sort(),
    );
    // The refused task is kept with its code and its name as written.
    expect(core.delegations.list(null).find((d) => d.state === 'refused')).toMatchObject({
      toAgentId: '',
      toName: 'Nobody',
      reason: 'unknownAgent',
    });
  }, 60_000);
});
