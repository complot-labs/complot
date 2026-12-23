import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseResume, parseStatus } from './reports';

const base64 = (text: string): string => Buffer.from(text).toString('base64');

describe('program status', () => {
  it('reads what the tools write', () => {
    expect(parseStatus('?')).toBe('query');
    expect(parseStatus('state=idle:app=codex')).toEqual({
      state: 'idle',
      id: null,
      kind: null,
      title: null,
      message: null,
    });
    const asks = `state=blocked:app=claude-code:kind=permission:msg=${base64('approve Bash: ls ·')}`;
    expect(parseStatus(asks)).toMatchObject({
      state: 'blocked',
      kind: 'permission',
      message: 'approve Bash: ls ·',
    });
    expect(parseStatus(`state=working:id=ses_1:title=${base64('A topic')}`)).toMatchObject({
      id: 'ses_1',
      title: 'A topic',
    });
  });

  it('refuses what is not a report whole', () => {
    const bad = [
      '',
      '?:states=idle',
      'state=sleeping',
      'app=codex',
      'state=idle:id=../../x y',
      `state=idle:msg=${base64('two\nlines')}`,
      'state=idle:msg=%%%',
      `state=idle:msg=${base64('x'.repeat(5000))}`,
    ];
    for (const payload of bad) expect(parseStatus(payload)).toBeNull();
    // Nothing turns the direction of the text it is shown in.
    expect(parseStatus(`state=done:msg=${base64('a\u202eb')}`)).toMatchObject({ message: 'ab' });
  });
});

describe('program resume', () => {
  const token = 'dummy-token-replace-me';
  const now = 1_795_543_200_000;
  const sign = (body: string, by = token): string =>
    `${body}:mac=${createHash('sha256').update(`${body}:${by}`).digest('hex')}`;
  const argv = ['pi', '--session', 'abc', ''].map(base64).join(',');
  const body = `pid=7:time=1795543200:argv=${argv}`;

  it("takes a command signed with the terminal's own token, and only then", () => {
    expect(parseResume(sign(body), token, now)).toEqual({ argv: ['pi', '--session', 'abc', ''] });
    expect(parseResume(sign('pid=7:time=1795543200:clear=1'), token, now)).toEqual({ argv: null });
    expect(parseResume(sign(body, 'another'), token, now)).toBeNull();
    expect(parseResume(body, token, now)).toBeNull();
    expect(parseResume(sign(body), token, now + 120_000)).toBeNull();
    expect(parseResume(sign(`${body}:need=newkey`), token, now)).toBeNull();
    expect(parseResume(sign('pid=7:time=1795543200:argv='), token, now)).toBeNull();
    const line = `pid=7:time=1795543200:argv=${base64('pi\nrm')}`;
    expect(parseResume(sign(line), token, now)).toBeNull();
  });
});
