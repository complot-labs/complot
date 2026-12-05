import { describe, expect, it } from 'vitest';
import type { SessionControl } from '../../shared/sessions';
import { cheapest } from './test-hooks';

function control(id: string, role: string, ids: readonly string[], defaultValue: string) {
  return {
    id,
    role,
    options: ids.map((optionId) => ({ id: optionId, label: optionId })),
    defaultValue,
  } as unknown as SessionControl;
}

describe('the cheapest choice for a live check', () => {
  it('takes the lowest effort by name when the tool lists them highest first', () => {
    const values = cheapest([
      control('model', 'model', ['big-model', 'big-model-fast'], 'big-model'),
      control('effort', 'effort', ['xhigh', 'high', 'medium', 'low'], 'high'),
    ]);
    expect(values).toEqual({ model: 'big-model-fast', effort: 'low' });
  });

  it('keeps the tool default when no name it knows is offered, and leaves access alone', () => {
    const values = cheapest([
      control('model', 'model', ['only-model'], 'only-model'),
      control('variant', 'effort', ['deep', 'deeper'], 'deep'),
      control('access', 'access', ['ask', 'auto'], 'ask'),
    ]);
    expect(values).toEqual({ model: 'only-model', variant: 'deep' });
  });
});
