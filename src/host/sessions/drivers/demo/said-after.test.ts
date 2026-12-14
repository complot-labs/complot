import { describe, expect, it } from 'vitest';
import { saidAfterCall } from './script';

describe('what the demo agent says after a call that asked the person', () => {
  it('says it waits, or that it stops, instead of trying another way', () => {
    const waiting = 'Waiting for the person: they have not answered "Open shop.test?" yet.';
    const denied = 'The person said no to "Open shop.test?". It was not done.';
    expect(saidAfterCall('navigate', {}, false, waiting)).toBe(
      'I asked you first. I will go on once you answer.',
    );
    expect(saidAfterCall('navigate', {}, false, denied)).toBe('Understood. I will not do that.');
    expect(saidAfterCall('navigate', {}, false, 'The page did not load')).toBe(
      'That did not work. I will try another way.',
    );
  });

  it('says nothing after handing a task on: the task’s card says it', () => {
    expect(saidAfterCall('assign', { agent: 'Scout', task: 'Find it.' }, true)).toBe('');
  });

  it('says nothing after a task was not taken: its card says why and what fixes it', () => {
    expect(saidAfterCall('assign', { agent: 'Scout' }, false, 'Scout is paused')).toBe('');
  });

  it('says nothing after creating an agent: its card says it', () => {
    expect(saidAfterCall('create_agent', { name: 'Scout' }, true)).toBe('');
  });

  it('says nothing after only looking at the team: there is nothing new to say', () => {
    expect(saidAfterCall('team_status', {}, true)).toBe('');
    expect(saidAfterCall('delegations', {}, true)).toBe('');
  });

  it('says nothing after answering for the person: its step says what it answered', () => {
    expect(saidAfterCall('answer_question', { agent: 'Scout', answer: 'Warm' }, true)).toBe('');
  });

  it('a watch started says what it waits for; its end and a list say nothing more', () => {
    expect(saidAfterCall('watch_page', { name: 'the score' }, true)).toBe(
      'I will tell you when the score changes.',
    );
    expect(saidAfterCall('watch_address', { url: 'https://score.test/' }, true)).toBe(
      'I will tell you when it changes.',
    );
    expect(saidAfterCall('stop_watch', { id: 'Score', reason: 'the match ended' }, true)).toBe('');
    expect(saidAfterCall('list_watches', {}, true)).toBe('');
  });

  it('says nothing after a bell: the bell line is the news', () => {
    expect(saidAfterCall('notify', { text: 'Goal · 2 – 0' }, true)).toBe('');
  });
});
