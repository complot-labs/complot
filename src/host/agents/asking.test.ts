import { describe, expect, it } from 'vitest';
import { composeInstructions, type InstructionInput } from './instructions';

/**
 * What an agent is told about asking, kept short enough for a free model to
 * follow: at every level it asks the person one question with a few options
 * when it lacks context, and it never asks in words for a permission; at the
 * level that asks nothing it is told it may act.
 */

const agent = {
  name: 'Scout',
  role: 'Shopping',
  instructions: '',
  workspace: 'C:\\data\\agents\\a1\\workspace',
  folders: [],
};

function told(tools: Partial<InstructionInput['tools']> = {}): string {
  return composeInstructions({
    agent,
    now: Date.parse('2026-12-13T10:00:00Z'),
    timeZone: 'Europe/Madrid',
    language: 'en',
    tools: {
      memory: true,
      browser: true,
      routines: true,
      agents: false,
      person: true,
      apps: [],
      spending: 'ask',
      ...tools,
    },
    toolsMissing: null,
    memories: { included: [], omitted: 0 },
  });
}

const UNCLEAR = 'ask them one short question with a few options';
const NO_PERMISSION = 'Never ask the person for permission in words';

describe('what an agent is told about asking', () => {
  it('asks when it lacks context, at every level', () => {
    for (const asksNothing of [false, true]) {
      const text = told({ asksNothing });
      expect(text).toContain(UNCLEAR);
      expect(text).toContain(NO_PERMISSION);
    }
  });

  it('is told it may act at the level that asks nothing, and nothing about waiting for an Allow', () => {
    const free = told({ asksNothing: true });
    expect(free).toContain('You may act without asking');
    expect(free).not.toContain('wait for the person to allow them');
    const careful = told({ asksNothing: false });
    expect(careful).not.toContain('You may act without asking');
    expect(careful).toContain('wait for the person to allow them');
  });

  it('says how money goes at each spending choice', () => {
    expect(told({ spending: 'ask' })).toContain('call request_purchase');
    expect(told({ spending: 'never' })).toContain('you may not place orders');
    const without = told({ asksNothing: true, spending: 'without' });
    expect(without).toContain('without asking');
    expect(without).not.toContain('call request_purchase');
    expect(without).toContain('Never type card numbers');
  });

  it('never tells it to ask for a confirmation', () => {
    expect(told()).not.toContain('a confirmation');
  });

  it('stays short: each line about asking fits a free model', () => {
    const lines = told({ asksNothing: true })
      .split('\n')
      .filter((line) => line.includes(UNCLEAR) || line.includes('You may act without asking'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.length).toBeLessThan(400);
  });

  it('without the person tool, says to put the question in the answer', () => {
    const text = told({ person: false });
    expect(text).not.toContain(UNCLEAR);
    expect(text).toContain(NO_PERMISSION);
  });
});
