import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFileLogger, redact } from './log';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('redact', () => {
  it('masks secret-looking keys and token-looking values', () => {
    expect(
      redact({
        apiKey: 'abc',
        nested: { accessToken: 'x', note: 'Authorization: Bearer abc.def-ghi' },
        list: ['sk-ABCDEFGHIJKLMNOPQRSTUV'],
        fine: 42,
      }),
    ).toEqual({
      apiKey: '[redacted]',
      nested: { accessToken: '[redacted]', note: 'Authorization: [redacted]' },
      list: ['[redacted]'],
      fine: 42,
    });
  });

  it('serializes errors', () => {
    expect(redact(new Error('nope'))).toMatchObject({ name: 'Error', message: 'nope' });
  });
});

describe('file logger', () => {
  it('writes JSON lines and rotates by size', () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-log-'));
    dirs.push(dir);
    const log = createFileLogger({ dir, name: 'test', process: 'unit', maxBytes: 400, keep: 2 });
    for (let i = 0; i < 20; i++) log.child('scope').info('line', { i, password: 'hunter2' });
    log.close();
    const files = readdirSync(dir).sort();
    expect(files).toEqual(['test.log', 'test.log.1', 'test.log.2']);
    const line = JSON.parse(
      readFileSync(join(dir, 'test.log'), 'utf8').trim().split('\n')[0] ?? '',
    );
    expect(line).toMatchObject({ level: 'info', process: 'unit', scope: 'scope', msg: 'line' });
    expect(line.fields.password).toBe('[redacted]');
  });
});
