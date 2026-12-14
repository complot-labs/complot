import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { turnPreview } from './preview';

const notify = (
  text: string,
  status: 'done' | 'failed' = 'done',
  name = 'mcp__complot-person__notify',
): Item => ({
  id: `n-${text}`,
  seq: 1,
  turnId: 't',
  at: 0,
  kind: 'tool',
  tool: {
    name,
    category: 'other',
    title: name,
    status,
    startedAt: 0,
    endedAt: 1,
    parentItemId: null,
    detail: { type: 'generic', input: JSON.stringify({ text }), output: 'Sent.' },
  },
});

describe('what the list of conversations shows for a turn', () => {
  it('shows the last words when the turn told the person nothing', () => {
    expect(turnPreview('Both orders are still on their way.', [])).toBe(
      'Both orders are still on their way.',
    );
  });

  it('shows the notification when the last words only said it again', () => {
    const told = notify('The two chairs shipped. They arrive Monday.');
    expect(turnPreview('The chairs shipped and arrive on Monday.', [told])).toBe(
      'The two chairs shipped. They arrive Monday.',
    );
    // And when the turn said nothing after it.
    expect(turnPreview('', [told])).toBe('The two chairs shipped. They arrive Monday.');
  });

  it('keeps last words that add to the notification: the conversation draws them', () => {
    const told = notify('The two chairs shipped.');
    expect(turnPreview('The lamp is late again, the shop says next week instead.', [told])).toBe(
      'The lamp is late again, the shop says next week instead.',
    );
  });

  it('reads only the app\u2019s own notify that went through', () => {
    const words = 'The chairs shipped.';
    expect(turnPreview(words, [notify('The chairs shipped!', 'failed')])).toBe(words);
    expect(turnPreview(words, [notify('The chairs shipped!', 'done', 'mcp__mail__notify')])).toBe(
      words,
    );
    expect(
      turnPreview(words, [notify('The chairs shipped!', 'done', 'complot-person.notify')]),
    ).toBe('The chairs shipped!');
  });

  it('shows the end of a routine when the last words only said it again, the bell too', () => {
    const end = {
      name: 'Order check',
      reason: 'every order has arrived',
      text: 'Order check ended: every order has arrived',
    };
    expect(
      turnPreview(
        'All four orders are in. I stopped checking.',
        [notify('All four orders arrived.')],
        [end],
      ),
    ).toBe(end.text);
    expect(turnPreview('', [], [end])).toBe(end.text);
    // Words that add something stand, as the conversation draws them.
    expect(
      turnPreview('The rug came with a scratch, so I asked the shop for a refund.', [], [end]),
    ).toBe('The rug came with a scratch, so I asked the shop for a refund.');
  });
});
