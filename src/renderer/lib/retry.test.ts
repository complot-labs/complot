import { describe, expect, it } from 'vitest';
import { RpcError } from '../../shared/rpc/errors';
import { isPassing, quietly } from './retry';

const now = () => Promise.resolve();

describe('quietly', () => {
  it('tries a read again while the host is slow or away, then has the answer', async () => {
    let asked = 0;
    const answer = await quietly(
      async () => {
        asked++;
        if (asked === 1) throw new RpcError('timeout', 'sessions.providers: no response');
        if (asked === 2) throw new RpcError('disconnected', 'connection lost');
        return 'agents';
      },
      [1, 1, 1],
      now,
    );
    expect(answer).toBe('agents');
    expect(asked).toBe(3);
  });

  it('throws at once a failure that trying again does not mend', async () => {
    let asked = 0;
    const read = quietly(
      async () => {
        asked++;
        throw new RpcError('agents.not_found', 'No such agent');
      },
      [1, 1],
      now,
    );
    await expect(read).rejects.toMatchObject({ code: 'agents.not_found' });
    expect(asked).toBe(1);
  });

  it('throws the last failure once the tries are spent', async () => {
    let asked = 0;
    const read = quietly(
      async () => {
        asked++;
        throw new RpcError('timeout', `try ${asked}`);
      },
      [1],
      now,
    );
    await expect(read).rejects.toMatchObject({ message: 'try 2' });
  });

  it('knows which failures pass by themselves', () => {
    expect(isPassing(new RpcError('timeout', ''))).toBe(true);
    expect(isPassing(new RpcError('internal', ''))).toBe(false);
    expect(isPassing(new Error('timeout'))).toBe(false);
  });
});
