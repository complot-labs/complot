import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ancestry,
  holderOf,
  type Lineage,
  type NamedProcess,
  parseNamedProcesses,
  parseNetstat,
  probe,
  threadPorts,
} from './ports';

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
  const row = (
    pid: number,
    parentPid: number,
    createdAt: number,
    name = 'node.exe',
  ): [number, NamedProcess] => [pid, { pid, parentPid, createdAt, name }];
  // The app 10 → terminal shells 20 (this thread) and 30 (another) → their servers. The app →
  // a tool's launcher 40 → node 42 → the tool 44, which serves a page of its own; the tool → the
  // shell of one of its commands 45 → the server that command started 41.
  const table = new Map<number, NamedProcess>([
    // The app was started from a shell: nothing above the app counts.
    row(10, 9, 100, 'complot.exe'),
    row(9, 8, 90, 'cmd.exe'),
    row(8, 1, 80, 'node.exe'),
    row(20, 10, 200, 'pwsh.exe'),
    row(21, 20, 300, 'cmd.exe'),
    row(22, 21, 310),
    row(30, 10, 200, 'pwsh.exe'),
    row(31, 30, 320),
    row(40, 10, 150, 'cmd.exe'),
    row(42, 40, 160),
    row(44, 42, 170, 'opencode.exe'),
    row(45, 44, 5000, 'bash.exe'),
    row(41, 45, 5001),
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
    expect(ancestry(22, table)).toEqual([22, 21, 20, 10, 9, 8]);
    expect(ancestry(41, table)).toEqual([41, 45, 44, 42, 40, 10, 9, 8]);
    expect(ancestry(60, table)).toEqual([60]);
  });

  it("counts the thread's terminals and its tool's commands as its own, and nothing else", () => {
    const always = lineage(() => true);
    expect(holderOf(22, table, always)).toBe('ours');
    expect(holderOf(31, table, always)).toBe('theirs');
    expect(holderOf(41, table, always)).toBe('ours');
    // Recorded: OpenCode's own local server answers / with a page; it is the tool, not its work.
    expect(holderOf(44, table, always)).toBe('theirs');
    expect(holderOf(42, table, always)).toBe('theirs');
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

  it('takes a server whose line is cut only when the turn named it and it began then', () => {
    const cut = new Map(table);
    for (const [pid, createdAt] of [
      [70, 5002],
      [72, 100],
      [73, 5003],
    ] as const) {
      cut.set(pid, { pid, parentPid: 99, createdAt, name: 'node.exe' });
    }
    const listening = [
      { port: 4318, pid: 70 },
      { port: 3000, pid: 72 },
      { port: 5000, pid: 73 },
      { port: 5173, pid: 41 },
      { port: 63122, pid: 44 },
      { port: 8080, pid: 22 },
    ];
    const taken = threadPorts(
      listening,
      cut,
      lineage((at) => at >= 5000),
      new Set([4318, 3000]),
      new Set([8080]),
    );
    // 3000 began before the turn, 5000 was never named, 63122 is the tool's own, 8080 is skipped.
    expect(taken.map((item) => item.port)).toEqual([4318, 5173]);
  });

  it('reads the process table with each program name', () => {
    const text = [
      '4 0 1700000000000 System',
      '812 640 1700000000500 Code Helper.exe',
      'not a row',
      '',
    ].join('\r\n');
    expect(parseNamedProcesses(text)).toEqual([
      { pid: 4, parentPid: 0, createdAt: 1700000000000, name: 'system' },
      { pid: 812, parentPid: 640, createdAt: 1700000000500, name: 'code helper.exe' },
    ]);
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
