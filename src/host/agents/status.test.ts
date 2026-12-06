import { describe, expect, it } from 'vitest';
import type { Agent } from '../../shared/agents';
import type { Item, ProviderLimits, Thread } from '../../shared/sessions';
import { stateWords } from './chief';
import { type StatusSources, StatusTracker } from './status';
import { agentStrings } from './strings';

interface World {
  paused?: boolean;
  threads?: readonly { id: string; state: string }[];
  limited?: number | null;
}

function tracker(world: World): StatusTracker {
  const agent = { id: 'a', providerId: 'p', paused: world.paused === true, tools: {} };
  const limits =
    world.limited === undefined
      ? null
      : { state: 'reached', windows: [{ usedPercent: 100, resetsAt: world.limited }] };
  const sources: StatusSources = {
    agent: () => agent as unknown as Agent,
    threads: () => (world.threads ?? []) as unknown as Thread[],
    provider: () => null,
    limits: () => limits as unknown as ProviderLimits | null,
    questions: () => [],
    tabs: () => [],
    browserAvailable: () => false,
    words: () => agentStrings.en,
  };
  return new StatusTracker(sources, () => undefined);
}

const request = (type: 'question' | 'approval', state: 'pending' | 'answered'): Item =>
  ({ id: 'r1', kind: 'request', request: { type, state } }) as unknown as Item;
const failedTurn = (error: string | null): Item =>
  ({ id: 'e1', kind: 'turnEnd', summary: { status: 'failed', error } }) as unknown as Item;

describe("what the roster is told about an agent's state", () => {
  it("asks for an answer when the agent's tool asks a question, and for a review otherwise", () => {
    const status = tracker({ threads: [{ id: 't', state: 'waiting' }] });
    expect(status.get('a')).toMatchObject({ state: 'waiting', waitingFor: 'review' });
    status.items('t', [{ op: 'replace', item: request('question', 'pending') }] as never);
    expect(status.get('a')).toMatchObject({
      state: 'waiting',
      waitingFor: 'answer',
      threadId: 't',
    });
    // Answered: whatever it waits for next is not that question.
    status.items('t', [{ op: 'replace', item: request('question', 'answered') }] as never);
    expect(status.get('a')).toMatchObject({ waitingFor: 'review' });
    status.items('t', [{ op: 'replace', item: request('approval', 'pending') }] as never);
    expect(status.get('a')).toMatchObject({ waitingFor: 'review' });
  });

  it('keeps a failure behind a pause and behind a plan limit', () => {
    const failed = [{ id: 't', state: 'failed' }];
    const alone = tracker({ threads: failed });
    alone.items('t', [{ op: 'replace', item: failedTurn('No network') }] as never);
    expect(alone.get('a')).toMatchObject({ state: 'failed', failed: true, error: 'No network' });

    const paused = tracker({ threads: failed, paused: true });
    paused.items('t', [{ op: 'replace', item: failedTurn('No network') }] as never);
    const behindPause = paused.get('a');
    expect(behindPause).toMatchObject({ state: 'paused', failed: true, error: 'No network' });
    expect(stateWords(behindPause)).toBe('paused; its last turn failed');

    const limited = tracker({ threads: failed, limited: 1_800_000_000_000 });
    const behindLimit = limited.get('a');
    expect(behindLimit).toMatchObject({ state: 'limited', failed: true, threadId: 't' });
    expect(stateWords(behindLimit)).toMatch(/^at its plan limit until .+; its last turn failed$/);
  });

  it('says nothing of a failure where there is none', () => {
    expect(tracker({ paused: true }).get('a')).toMatchObject({ state: 'paused', failed: false });
    expect(tracker({ limited: null }).get('a')).toMatchObject({ state: 'limited', failed: false });
    expect(stateWords(tracker({ paused: true }).get('a'))).toBe('paused');
  });
});
