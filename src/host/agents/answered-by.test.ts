import { describe, expect, it } from 'vitest';
import type { AnswerVia, PersonRequest, RequestAnswer } from '../../shared/sessions';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { agentsMigrations } from './migrations';
import { Questions } from './questions';

/**
 * Who answered an agent's ask is never guessed: an answer the person did not give is never
 * recorded as theirs, and every answer leaves one audit line (how it arrived, who gave it,
 * never its words).
 */
function rig() {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
  db.prepare(
    `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id,
       controls, browser_mode, tools, workspace, folders, sort, created_at, updated_at)
     VALUES ('a', 'Vera', '', 'blue', 'x', '', 'demo', '{}', 'guided', '{}', 'w', '[]', 1, 1, 1)`,
  ).run();
  const lines: { message: string; fields: Readonly<Record<string, unknown>> }[] = [];
  const pending: { answer: (value: RequestAnswer & { via?: AnswerVia }) => void }[] = [];
  const questions = new Questions(db, {
    // The ask shows as a request in the turn; the test answers it as the interface would.
    ask: (_thread: string, _request: PersonRequest) =>
      new Promise((resolve) => pending.push({ answer: resolve })),
    deliver: async () => undefined,
    note: () => 'n',
    lastTurn: () => null,
    emit: () => undefined,
    now: () => 1,
    words: { open: (t) => t, answered: (t) => t, dismissed: (t) => t },
    log: (message, fields) => lines.push({ message, fields }),
  });
  const ask = (question: string, options: string[]) =>
    questions.ask({
      agentId: 'a',
      threadId: 't',
      text: question,
      options,
      allowText: true,
      waitMs: 5000,
      signal: new AbortController().signal,
    });
  const audits = () => lines.filter((line) => line.message === 'request answered');
  return { questions, pending, ask, audits };
}

describe('who answered an ask', () => {
  it('records the person only for what the person gave', async () => {
    const { questions, pending, ask } = rig();
    const paid = ask('Is invoice 2041 paid?', ['Yes', 'No, not yet']);
    pending.at(-1)?.answer({ choiceId: null, text: null, picks: { answer: ['o1'] }, via: 'key' });
    await expect(paid).resolves.toMatchObject({ state: 'answered', answer: 'No, not yet' });
    const [first] = questions.list('a');
    expect(first).toMatchObject({ answer: 'No, not yet', answeredBy: 'person' });

    // A test hook's answer is the test's.
    const tone = ask('Which tone?', ['Warm', 'Dry']);
    pending.at(-1)?.answer({ choiceId: null, text: null, picks: { answer: ['o0'] }, via: 'test' });
    await expect(tone).resolves.toMatchObject({ state: 'answered', answer: 'Warm' });
    expect(questions.list('a').find((q) => q.text === 'Which tone?')).toMatchObject({
      answeredBy: 'test',
    });
  });

  it('takes nothing picked and nothing typed as no answer at all', async () => {
    const { questions, pending, ask } = rig();
    const asked = ask('Is invoice 2041 paid?', ['Yes', 'No, not yet']);
    pending.at(-1)?.answer({ choiceId: null, text: null, picks: {}, via: 'test' });
    await expect(asked).resolves.toMatchObject({ state: 'cancelled' });
    expect(questions.list('a')[0]).toMatchObject({
      state: 'cancelled',
      answer: null,
      answeredBy: null,
    });
  });

  it('leaves an audit line for an answer given from its notice, or by the chief', async () => {
    const { questions, ask, audits } = rig();
    // The asking call gave up: the question waits as an open notice.
    const first = questions.ask({
      agentId: 'a',
      threadId: 't',
      text: 'Is invoice 2041 paid?',
      options: ['Yes', 'No, not yet'],
      allowText: true,
      waitMs: 1,
      signal: new AbortController().signal,
    });
    await expect(first).resolves.toMatchObject({ state: 'pending' });
    const [asked] = questions.list('a');
    questions.answer(asked?.id ?? '', 'No, not yet', null, 'press');
    void ask('Which tone?', []);
    const tone = questions.list('a').find((q) => q.text === 'Which tone?');
    questions.answer(tone?.id ?? '', 'Something warm and short', { id: 'chief', name: 'Lead' });
    expect(questions.get(asked?.id ?? '')).toMatchObject({ answeredBy: 'person' });
    expect(questions.get(tone?.id ?? '')).toMatchObject({ answeredBy: 'chief' });
    expect(audits().map((line) => line.fields)).toEqual([
      {
        thread: 't',
        request: asked?.id,
        kind: 'question',
        choice: 'answer:o1',
        typed: null,
        via: 'press',
        by: 'person',
      },
      {
        thread: 't',
        request: tone?.id,
        kind: 'question',
        choice: 'typed',
        typed: 24,
        via: 'chief',
        by: 'chief',
      },
    ]);
    // Answers can be private: their words never reach the log.
    expect(JSON.stringify(audits())).not.toContain('warm and short');
  });
});
