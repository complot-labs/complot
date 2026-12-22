import { describe, expect, it, vi } from 'vitest';
import { RpcClient } from './client';
import { RpcError } from './errors';
import { RpcServer } from './server';
import type { DomainSpec } from './spec';
import { createMemoryTransportPair } from './transport';

interface MathDomain extends DomainSpec {
  methods: {
    add: { params: { a: number; b: number }; result: number };
    fail: { params: undefined; result: never };
    crash: { params: undefined; result: never };
    never: { params: undefined; result: never };
  };
  events: { tick: { n: number } };
}
type TestContract = { math: MathDomain };

function setup(options: { timeoutMs?: number } = {}) {
  const handlers: Record<string, (params: unknown) => unknown> = {
    'math.add': (params) => {
      const { a, b } = params as { a: number; b: number };
      return a + b;
    },
    'math.fail': () => {
      throw new RpcError('math.bad_input', 'Nope', { field: 'a' });
    },
    'math.crash': () => {
      throw new Error('boom');
    },
    'math.never': () => new Promise(() => undefined),
  };
  const internal = vi.fn();
  const server = new RpcServer({
    resolve: (method) => handlers[method],
    onInternalError: internal,
  });
  const client = new RpcClient<TestContract>({ timeoutMs: options.timeoutMs ?? 1000 });
  const connect = () => {
    const [clientEnd, serverEnd] = createMemoryTransportPair();
    server.accept(serverEnd, { id: 'test', kind: 'test' });
    client.attach(clientEnd);
    return { clientEnd, serverEnd };
  };
  return { server, client, connect, internal };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('rpc', () => {
  it('calls a method and returns its result', async () => {
    const { client, connect } = setup();
    connect();
    await expect(client.call('math.add', { a: 2, b: 3 })).resolves.toBe(5);
  });

  it('carries domain errors as structured objects', async () => {
    const { client, connect } = setup();
    connect();
    const error = await client.call('math.fail').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({ code: 'math.bad_input', message: 'Nope', data: { field: 'a' } });
  });

  it('reports unexpected failures as internal and tells the server log', async () => {
    const { client, connect, internal } = setup();
    connect();
    await expect(client.call('math.crash')).rejects.toMatchObject({ code: 'internal' });
    expect(internal).toHaveBeenCalledOnce();
  });

  it('rejects unknown methods', async () => {
    const { client, connect } = setup();
    connect();
    const untyped = client as unknown as RpcClient<{
      math: {
        methods: { missing: { params: undefined; result: void } };
        events: Record<string, never>;
      };
    }>;
    await expect(untyped.call('math.missing')).rejects.toMatchObject({ code: 'unknown_method' });
  });

  it('times out with a typed error', async () => {
    const { client, connect } = setup({ timeoutMs: 30 });
    connect();
    await expect(client.call('math.never')).rejects.toMatchObject({ code: 'timeout' });
  });

  it('hands a call without an answer to the caller in its own words, the name of the call to a log', async () => {
    const heard: string[] = [];
    const [clientEnd] = createMemoryTransportPair();
    const client = new RpcClient<TestContract>({
      startLimitMs: 20,
      onNoAnswer: (code, detail) => {
        heard.push(detail);
        return `words for ${code}`;
      },
    });
    client.attach(clientEnd);
    await expect(client.call('math.never')).rejects.toMatchObject({
      code: 'timeout',
      message: 'words for timeout',
    });
    expect(heard).toEqual([expect.stringContaining('math.never')]);
  });

  it('queues calls while detached and sends them on attach', async () => {
    const { client, connect } = setup();
    const pending = client.call('math.add', { a: 1, b: 1 });
    await flush();
    connect();
    await expect(pending).resolves.toBe(2);
  });

  it('holds calls while the server is starting: their limit starts once it is ready', async () => {
    const { server, client } = setup({ timeoutMs: 30 });
    const [clientEnd, serverEnd] = createMemoryTransportPair();
    client.attach(clientEnd);
    expect(client.status).toBe('connecting');
    const pending = client.call('math.add', { a: 1, b: 2 });
    // Longer than the call's own limit: a starting server does not count against it.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(client.status).toBe('connecting');
    server.accept(serverEnd, { id: 'test', kind: 'test' });
    await expect(pending).resolves.toBe(3);
    expect(client.status).toBe('connected');
  });

  it('fails a held call when the server never starts', async () => {
    const client = new RpcClient<TestContract>({ timeoutMs: 1000, startLimitMs: 20 });
    client.attach(createMemoryTransportPair()[0]);
    await expect(client.call('math.add', { a: 1, b: 1 })).rejects.toMatchObject({
      code: 'timeout',
    });
  });

  it('keeps the limit of a call made after the connection was lost', async () => {
    const { client, connect } = setup({ timeoutMs: 30 });
    connect();
    await flush();
    client.detach();
    await expect(client.call('math.add', { a: 1, b: 1 })).rejects.toMatchObject({
      code: 'timeout',
    });
  });

  it('fails in-flight calls when the connection drops', async () => {
    const { client, connect } = setup();
    connect();
    const pending = client.call('math.never');
    await flush();
    client.detach();
    await expect(pending).rejects.toMatchObject({ code: 'disconnected' });
    expect(client.status).toBe('disconnected');
  });

  it('delivers events only to subscribers and renews subscriptions after reconnecting', async () => {
    const { server, client, connect } = setup();
    const seen: number[] = [];
    client.on('math.tick', ({ n }) => seen.push(n));
    connect();
    await flush();
    server.publish('math.tick', { n: 1 });
    server.publish('math.other', { n: 99 });
    await flush();
    expect(seen).toEqual([1]);

    client.detach();
    connect();
    await flush();
    server.publish('math.tick', { n: 2 });
    await flush();
    expect(seen).toEqual([1, 2]);
  });

  it('stops delivering after unsubscribe', async () => {
    const { server, client, connect } = setup();
    const seen: number[] = [];
    const off = client.on('math.tick', ({ n }) => seen.push(n));
    connect();
    await flush();
    off();
    await flush();
    server.publish('math.tick', { n: 1 });
    await flush();
    expect(seen).toEqual([]);
  });

  it('isolates a failing event handler', async () => {
    const onHandlerError = vi.fn();
    const server = new RpcServer({ resolve: () => undefined });
    const client = new RpcClient<TestContract>({ onHandlerError });
    const [a, b] = createMemoryTransportPair();
    server.accept(b, { id: 't', kind: 'test' });
    const seen: number[] = [];
    client.on('math.tick', () => {
      throw new Error('handler bug');
    });
    client.on('math.tick', ({ n }) => seen.push(n));
    client.attach(a);
    await flush();
    server.publish('math.tick', { n: 7 });
    await flush();
    expect(seen).toEqual([7]);
    expect(onHandlerError).toHaveBeenCalledOnce();
  });

  it('ignores malformed frames', async () => {
    const { client, connect } = setup();
    const { serverEnd } = connect();
    serverEnd.send({ kind: 'result', id: 'x' } as never);
    await expect(client.call('math.add', { a: 1, b: 2 })).resolves.toBe(3);
  });
});
