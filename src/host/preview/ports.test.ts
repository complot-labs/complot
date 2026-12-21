import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProcessRow } from '../terminal/processes';
import { ancestry, holderOf, type Lineage, parseNetstat, probe } from './ports';

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

function serve(type: string, body: string): Promise<string> {
  const server = createServer((_, res) => {
    res.writeHead(200, { 'content-type': type });
    res.end(body);
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(
        `http://localhost:${typeof address === 'object' && address !== null ? address.port : 0}/`,
      );
    });
  });
}

describe('parseNetstat', () => {
  it('reads listening ports in any language of Windows', () => {
    const english = [
      'Active Connections',
      '',
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1040',
      '  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       8812',
      '  TCP    127.0.0.1:5173         127.0.0.1:50122        ESTABLISHED     8812',
      '  TCP    192.168.1.5:139        0.0.0.0:0              LISTENING       4',
      '  TCP    [::]:3000              [::]:0                 LISTENING       9120',
      '  TCP    [::1]:4321             [::]:0                 LISTENING       9300',
      '  UDP    0.0.0.0:5353           *:*                                    2210',
    ].join('\r\n');
    expect(parseNetstat(english)).toEqual([
      { port: 135, pid: 1040 },
      { port: 5173, pid: 8812 },
      { port: 3000, pid: 9120 },
      { port: 4321, pid: 9300 },
    ]);
    const spanish = '  TCP    127.0.0.1:8000         0.0.0.0:0              ESCUCHANDO      777';
    expect(parseNetstat(spanish)).toEqual([{ port: 8000, pid: 777 }]);
  });
});

describe('who holds a port', () => {
  const row = (pid: number, parentPid: number, createdAt: number): [number, ProcessRow] => [
    pid,
    { pid, parentPid, createdAt },
  ];
  // app 10 → terminal shells 20 (this thread) and 30 (another) → servers; app → tool 40 → server.
  const table = new Map<number, ProcessRow>([
    row(10, 1, 100),
    row(20, 10, 200),
    row(21, 20, 300),
    row(22, 21, 310),
    row(30, 10, 200),
    row(31, 30, 320),
    row(40, 10, 150),
    row(41, 40, 5000),
    row(50, 2, 400),
    // A parent id taken again by a later process: the line stops there.
    row(60, 61, 500),
    row(61, 10, 900),
  ]);
  const lineage = (toolsStarted: (at: number) => boolean): Lineage => ({
    ours: new Set([20]),
    theirs: new Set([30]),
    appPid: 10,
    toolsStarted,
  });

  it('follows a process up to whoever started it', () => {
    expect(ancestry(22, table)).toEqual([22, 21, 20, 10]);
    expect(ancestry(60, table)).toEqual([60]);
  });

  it("counts the thread's terminals and its tool's processes as its own, and nothing else", () => {
    const always = lineage(() => true);
    expect(holderOf(22, table, always)).toBe('ours');
    expect(holderOf(31, table, always)).toBe('theirs');
    expect(holderOf(41, table, always)).toBe('ours');
    // Started by a tool while another folder's thread also worked: not told apart, not taken.
    expect(
      holderOf(
        41,
        table,
        lineage(() => false),
      ),
    ).toBe('theirs');
    // Another program of the computer.
    expect(holderOf(50, table, always)).toBe('unknown');
    expect(holderOf(10, table, always)).toBe('theirs');
  });
});

describe('probe', () => {
  it('tells a page from data, and silence from both', async () => {
    expect(await probe(await serve('text/html; charset=utf-8', '<p>hi</p>'), 1500)).toBe('page');
    expect(await probe(await serve('application/json', '{}'), 1500)).toBe('other');
    const closed = await serve('text/html', '');
    for (const server of servers.splice(0)) server.close();
    expect(await probe(closed, 800)).toBeNull();
  });
});
