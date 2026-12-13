import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { buildRows } from './model';

/**
 * A stopped turn with messages still queued: its end says it stopped (the
 * stop folds into it as before), and what still waits is a line of its own,
 * seen without opening anything.
 */

let seq = 0;
const at = (id: string, turnId: string | null) => ({ id, seq: seq++, turnId, at: 1000 + seq });

const items: Item[] = [
  { ...at('u', 't'), kind: 'user', text: 'slow', attachments: [] },
  { ...at('x', 't'), kind: 'text', text: 'Line 1.', streaming: false },
  {
    ...at('n1', 't'),
    kind: 'notice',
    notice: { level: 'info', code: 'interrupted', text: 'Stopped', resetsAt: null, action: null },
  },
  {
    ...at('e', 't'),
    kind: 'turnEnd',
    summary: {
      status: 'interrupted',
      durationMs: 4000,
      model: null,
      filesChanged: 0,
      added: 0,
      removed: 0,
      error: null,
    },
  },
  {
    ...at('n2', 't'),
    kind: 'notice',
    notice: {
      level: 'info',
      code: 'queueHeld',
      text: '1 message waits in the queue. Send it when you are ready.',
      resetsAt: null,
      action: null,
    },
  },
];

describe('a stop with messages queued', () => {
  it('ends the turn saying it stopped, then says on its own line what waits', () => {
    const rows = buildRows(items, { running: false });
    expect(rows.map((row) => row.kind)).toEqual(['user', 'text', 'footer', 'notice']);
    const last = rows.at(-1);
    expect(last?.kind === 'notice' ? last.item.notice.code : null).toBe('queueHeld');
  });
});
