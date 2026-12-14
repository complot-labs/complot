import { describe, expect, it } from 'vitest';
import type { Agent, AgentQuestion, AgentStatus, Delegation } from '../../../../shared/agents';
import { detailSections } from '../model';
import { chiefStrings } from './strings';
import {
  answeredByChief,
  answerShown,
  chainOf,
  chiefDraws,
  lifeOf,
  rootOf,
  workingFor,
} from './team-model';

const task = (id: string, extra: Partial<Delegation> = {}): Delegation =>
  ({
    id,
    parentId: null,
    fromAgentId: 'chief',
    toAgentId: 'writer',
    toName: 'Writer',
    task: 'Draft the note.',
    state: 'working',
    fromThreadId: 'tc',
    fromItemId: 'n1',
    toThreadId: 'tw',
    toItemId: 'n2',
    toTurnId: null,
    reply: null,
    error: null,
    reason: null,
    toolError: null,
    resetsAt: null,
    createdAt: 1,
    updatedAt: 1,
    endedAt: null,
    ...extra,
  }) as Delegation;

const status = (extra: Partial<AgentStatus>): AgentStatus =>
  ({
    agentId: 'writer',
    state: 'idle',
    activity: null,
    activityKind: null,
    waitingFor: null,
    threadId: null,
    questionId: null,
    resetsAt: null,
    failed: false,
    error: null,
    ...extra,
  }) as AgentStatus;

describe('a task the chief handed out', () => {
  it('is one card for the task and its follow-ups, oldest first', () => {
    const root = task('d1', { state: 'replied', reply: 'Here.' });
    const more = task('d2', { parentId: 'd1', createdAt: 5 });
    const other = task('d3', { createdAt: 3 });
    const all = { d1: root, d2: more, d3: other };
    expect(chainOf(root, all).map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(rootOf(more, all).id).toBe('d1');
    expect(rootOf(other, all).id).toBe('d3');
  });

  it('says where it stands, the last round deciding', () => {
    const root = task('d1');
    expect(lifeOf([task('d1', { state: 'sent' })], undefined)).toBe('sent');
    expect(lifeOf([root], status({ state: 'working', threadId: 'tw' }))).toBe('working');
    // Waiting on the person in the task's own conversation: the person is needed.
    expect(lifeOf([root], status({ state: 'waiting', threadId: 'tw' }))).toBe('waiting');
    expect(lifeOf([root], status({ state: 'waiting', threadId: 'elsewhere' }))).toBe('working');
    expect(lifeOf([root], status({ state: 'limited' }))).toBe('limited');
    const answered = task('d1', { state: 'replied' });
    expect(lifeOf([answered], undefined)).toBe('answered');
    expect(lifeOf([answered, task('d2', { parentId: 'd1' })], undefined)).toBe('working');
    expect(lifeOf([task('d1', { state: 'done' })], undefined)).toBe('done');
    expect(lifeOf([task('d1', { state: 'failed' })], undefined)).toBe('failed');
    expect(lifeOf([task('d1', { state: 'refused' })], undefined)).toBe('refused');
  });

  it('holds the latest answer once the task has one, never an older one under new work', () => {
    const first = task('d1', { state: 'replied', reply: 'Open 10 to 5.' });
    expect(answerShown([first], 'answered')).toBe('Open 10 to 5.');
    // A follow-up at work: the card says what it does now, not the earlier answer under it.
    const more = task('d2', { parentId: 'd1', state: 'working' });
    expect(answerShown([first, more], 'working')).toBeNull();
    expect(answerShown([first, more], 'waiting')).toBeNull();
    expect(answerShown([first, task('d2', { parentId: 'd1', state: 'sent' })], 'sent')).toBeNull();
    const told = task('d2', { parentId: 'd1', state: 'done', reply: 'Closed on Mondays.' });
    expect(answerShown([first, told], 'done')).toBe('Closed on Mondays.');
    // A failed or refused round says why, not an answer.
    expect(
      answerShown([first, task('d2', { parentId: 'd1', state: 'failed' })], 'failed'),
    ).toBeNull();
    expect(answerShown([task('d1', { state: 'replied', reply: '  ' })], 'answered')).toBeNull();
  });

  it('keeps the answer in the card: the chief’s conversation does not say it again', () => {
    const chief = { id: 'chief', primary: true };
    const answer = {
      kind: 'agent',
      agentId: 'writer',
      name: 'Writer',
      about: { kind: 'delegation', id: 'd1', direction: 'answer' },
      said: 'Here.',
    } as const;
    expect(chiefDraws(answer, task('d1'), chief)).toBe('card');
    expect(
      chiefDraws(
        { ...answer, about: { ...answer.about, direction: 'failure' } },
        task('d1'),
        chief,
      ),
    ).toBe('card');
    // Another agent's tasks keep their bubbles.
    expect(chiefDraws(answer, task('d1'), { id: 'chief', primary: false })).toBeNull();
    expect(chiefDraws(answer, task('d1', { fromAgentId: 'other' }), chief)).toBeNull();
    // The task itself, in the agent's conversation, is the conversation's own.
    expect(
      chiefDraws({ ...answer, about: { ...answer.about, direction: 'task' } }, task('d1'), chief),
    ).toBeNull();
    // What woke the chief about a task whose card is right here is said by the card.
    const news = { ...answer, about: { ...answer.about, direction: 'news' } } as const;
    expect(chiefDraws(news, task('d1'), chief)).toBe('card');
    // A task gone from the team leaves no card: the line says who needs the person.
    expect(chiefDraws(news, null, chief)).toBe('news');
  });

  it('hides the answer message the chief gave for the person: the question’s card says it', () => {
    const question = { id: 'q1', answeredBy: 'chief' } as AgentQuestion;
    const origin = { kind: 'answer', questionId: 'q1', said: 'Warm' } as const;
    expect(answeredByChief(origin, { q1: question })).toBe(true);
    expect(answeredByChief(origin, { q1: { ...question, answeredBy: null } })).toBe(false);
    expect(answeredByChief(null, {})).toBe(false);
  });
});

describe('the roster', () => {
  const agents = [
    { id: 'chief', name: 'Vera', primary: true },
    { id: 'lead2', name: 'Bo', primary: false },
  ] as Agent[];

  it('says whom an agent works for, only while it works on the chief’s task', () => {
    const all = { d1: task('d1') };
    const working = status({ state: 'working', threadId: 'tw' });
    expect(workingFor('writer', working, all, agents)?.name).toBe('Vera');
    expect(workingFor('writer', status({ state: 'idle' }), all, agents)).toBeNull();
    expect(
      workingFor('writer', status({ state: 'working', threadId: 'other' }), all, agents),
    ).toBeNull();
    expect(
      workingFor('writer', working, { d1: task('d1', { fromAgentId: 'lead2' }) }, agents),
    ).toBeNull();
    expect(
      workingFor('writer', working, { d1: task('d1', { state: 'replied' }) }, agents),
    ).toBeNull();
    expect(chiefStrings.en.workingFor('Vera')).toBe('Working for Vera');
    expect(chiefStrings.es.workingFor('Vera')).toBe('Trabajando para Vera');
  });
});

describe('the chief’s details', () => {
  const base = {
    tools: { browser: false, memory: true, routines: true, agents: true, apps: true },
  };

  it('hold its team only for the agent that leads', () => {
    expect(detailSections({ ...base, primary: true })).toContain('team');
    expect(detailSections({ ...base, primary: true }).indexOf('team')).toBe(
      detailSections({ ...base, primary: true }).indexOf('tools') + 1,
    );
    expect(detailSections({ ...base, primary: false })).not.toContain('team');
    expect(detailSections(base)).not.toContain('team');
  });
});
