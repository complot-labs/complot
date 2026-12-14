import { describe, expect, it } from 'vitest';
import type { AgentStatus } from '../../../shared/agents';
import { headerState } from './header-state';
import { agentsStrings } from './strings';

const en = agentsStrings.en;
const es = agentsStrings.es;

const status = (state: AgentStatus['state'], more: Partial<AgentStatus> = {}): AgentStatus =>
  ({
    state,
    waitingFor: null,
    threadId: null,
    questionId: null,
    failed: false,
    resetsAt: null,
    ...more,
  }) as unknown as AgentStatus;

describe('the state beside an agent’s name', () => {
  it('says each state in the app’s words and its color', () => {
    expect(headerState(status('working'), en, 'en')).toEqual({ tone: 'busy', words: 'Working' });
    expect(headerState(status('waiting'), en, 'en')).toEqual({
      tone: 'warn',
      words: 'Waiting for you',
    });
    expect(headerState(status('paused'), en, 'en')).toEqual({ tone: 'neutral', words: 'Paused' });
    expect(headerState(status('limited'), en, 'en')).toEqual({
      tone: 'warn',
      words: 'Plan limit reached',
    });
    expect(headerState(status('failed'), en, 'en')).toEqual({ tone: 'bad', words: 'Failed' });
    expect(headerState(status('working'), es, 'es')?.words).toBe('Trabajando');
    expect(headerState(status('waiting'), es, 'es')?.words).toBe('Espera respuesta');
  });

  it('says what it waits for in the one word the card and the roster use', () => {
    expect(headerState(status('waiting', { waitingFor: 'answer' }), en, 'en')?.words).toBe(
      'Waits for your answer',
    );
    expect(headerState(status('waiting', { waitingFor: 'review' }), en, 'en')?.words).toBe(
      'Waits for your review',
    );
    expect(headerState(status('waiting', { waitingFor: 'review' }), es, 'es')?.words).toBe(
      'Espera una revisión',
    );
    expect(headerState(status('waiting', { waitingFor: 'takeOver' }), en, 'en')?.words).toBe(
      'Asks you to take over the page',
    );
  });

  it('a pause or a plan limit in front of a failed turn says both, in red', () => {
    expect(headerState(status('paused', { failed: true }), en, 'en')).toEqual({
      tone: 'bad',
      words: 'Paused · failed',
    });
    expect(headerState(status('limited', { failed: true }), en, 'en')?.tone).toBe('bad');
  });

  it('a plan limit with a known reset says when', () => {
    const at = new Date(2026, 0, 5, 15, 0, 0).getTime();
    expect(headerState(status('limited', { resetsAt: at }), en, 'en')?.words).toBe(
      'Plan limit until 3:00 pm',
    );
  });

  it('says nothing at rest', () => {
    expect(headerState(undefined, en, 'en')).toBeNull();
    expect(headerState(status('idle'), en, 'en')).toBeNull();
    expect(headerState(status('doneUnread'), en, 'en')).toBeNull();
  });

  it('says nothing while the person holds a page: the pill says who has it', () => {
    expect(headerState(status('working'), en, 'en', true)).toBeNull();
    expect(headerState(status('waiting'), en, 'en', true)).toBeNull();
    // What handing the page back does not change is still said.
    expect(headerState(status('failed'), en, 'en', true)?.words).toBe('Failed');
  });
});
