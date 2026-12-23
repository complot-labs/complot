import { describe, expect, it } from 'vitest';
import type { Logger } from '../node/log';
import type { ConnectionStatus } from '../shared/rpc/client';
import { type AwakeOptions, startAwake } from './awake';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

function made(awake: boolean) {
  const held = new Set<number>();
  let next = 1;
  let tell: (awake: boolean) => void = () => undefined;
  let status: (status: ConnectionStatus) => void = () => undefined;
  const off = startAwake({
    client: {
      status: 'connected',
      call: async () => awake,
      on: (_topic: string, listener: (awake: boolean) => void) => {
        tell = listener;
        return () => undefined;
      },
      onStatus: (listener: (status: ConnectionStatus) => void) => {
        status = listener;
        return () => undefined;
      },
    } as unknown as AwakeOptions['client'],
    blocker: {
      start: (type) => {
        expect(type).toBe('prevent-app-suspension');
        held.add(next);
        return next++;
      },
      stop: (id) => held.delete(id),
    },
    log: silent,
  });
  return {
    held,
    off,
    tell: (now: boolean) => tell(now),
    host: (now: ConnectionStatus) => status(now),
  };
}

describe('keeping the computer awake', () => {
  it('holds once while the host says so, and lets go the moment it does not', async () => {
    const one = made(false);
    await Promise.resolve();
    expect(one.held.size).toBe(0);
    one.tell(true);
    one.tell(true);
    expect(one.held.size).toBe(1);
    one.tell(false);
    expect(one.held.size).toBe(0);
  });

  it('lets go when the host stops, and at quit for good', async () => {
    const one = made(true);
    await expect.poll(() => one.held.size).toBe(1);
    one.host('disconnected');
    expect(one.held.size).toBe(0);
    one.host('connected');
    await expect.poll(() => one.held.size).toBe(1);
    one.off();
    one.tell(true);
    expect(one.held.size).toBe(0);
  });
});
