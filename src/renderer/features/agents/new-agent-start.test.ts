import { describe, expect, it } from 'vitest';
import type { ProviderStatus, SessionControl } from '../../../shared/sessions';
import { startTool, startValues } from './new-agent-start';

const tool = (id: string, state: ProviderStatus['state'] = 'ready'): ProviderStatus =>
  ({ id, name: id, state }) as ProviderStatus;
const option = (id: string, risk = 'none', unavailable: string | null = null) => ({
  id,
  label: id,
  hint: null,
  risk,
  group: null,
  unavailable,
});
const controls = [
  { id: 'model', role: 'model', label: 'Model', options: [option('deep')], value: 'deep' },
  { id: 'effort', role: 'effort', label: 'Effort', options: [option('low')], value: 'low' },
  {
    id: 'mode',
    role: 'access',
    label: 'Mode',
    options: [option('ask'), option('plan', 'none', 'not here'), option('bypass', 'unrestricted')],
    value: 'ask',
  },
] as unknown as readonly SessionControl[];

describe('the tool a new agent starts with', () => {
  const agents = [
    { providerId: 'codex', createdAt: 2 },
    { providerId: 'claude', createdAt: 1 },
  ];

  it('is the chosen one, else the last agent’s, else the first that is ready', () => {
    const tools = [tool('claude'), tool('codex'), tool('grok')];
    expect(startTool(tools, agents, 'grok')?.id).toBe('grok');
    expect(startTool(tools, agents, '')?.id).toBe('codex');
    expect(startTool(tools, [], '')?.id).toBe('claude');
  });

  it('gives its place while it is not ready', () => {
    const tools = [tool('claude'), tool('codex'), tool('grok', 'signedOut')];
    expect(startTool(tools, agents, 'grok')?.id).toBe('codex');
    expect(startTool([tool('grok', 'signedOut')], agents, 'grok')?.id).toBe('grok');
    expect(startTool([], agents, 'grok')).toBeNull();
  });
});

describe('the values a new agent starts with', () => {
  it('keeps what was chosen, an effort of another model included', () => {
    expect(startValues({ model: 'deep', effort: 'max', mode: 'ask' }, controls)).toEqual({
      model: 'deep',
      effort: 'max',
      mode: 'ask',
    });
    expect(startValues(undefined, controls)).toEqual({});
  });

  it('never starts an agent in a mode that asks nothing, or in one the tool does not have', () => {
    expect(startValues({ mode: 'bypass' }, controls)).toEqual({});
    expect(startValues({ mode: 'plan' }, controls)).toEqual({});
    expect(startValues({ mode: 'gone' }, controls)).toEqual({});
    expect(startValues({ sandbox: 'off' }, controls)).toEqual({});
  });
});
