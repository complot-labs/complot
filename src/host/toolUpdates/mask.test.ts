import { describe, expect, it } from 'vitest';
import { maskOutput, outputForLog, SAID_LIMIT, saidOf } from './mask';

describe('what an update printed, made fit to show and to keep', () => {
  it('masks e-mail addresses and anything shaped like a key', () => {
    const text = [
      'Signed in as someone.else@example.org',
      'npm error 401 Unauthorized - token=npm_abcdefghijklmnopqrstuvwxyz0123456789',
      'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123',
      'using key ABCD1234efgh5678ijkl9012mnop3456qrst',
      'cache at C:\\Users\\someone\\AppData\\Local\\npm-cache',
      'Latest version available: 2026.12.14-b001b4d',
    ].join('\n');
    const masked = maskOutput(text);
    expect(masked).not.toMatch(/someone\.else|example\.org/);
    expect(masked).not.toMatch(/abcdefghijklmnop/);
    expect(masked).not.toMatch(/ABCD1234efgh/);
    expect(masked).toContain('token=***');
    expect(masked).toContain('C:\\Users\\someone\\AppData\\Local\\npm-cache');
    expect(masked).toContain('Latest version available: 2026.12.14-b001b4d');
  });

  it('keeps the end of a long output for the log, where the reason is', () => {
    const text = `${'x '.repeat(20_000)}\nnpm error code EBUSY`;
    const kept = outputForLog(text, 1000);
    expect(kept.length).toBeLessThanOrEqual(1001);
    expect(kept.startsWith('…')).toBe(true);
    expect(kept.endsWith('npm error code EBUSY')).toBe(true);
  });

  it('gives the tool’s own last line, cut to one line on the card', () => {
    expect(saidOf('Checking for updates...\nError: Update failed: HTTP 401\n\n')).toBe(
      'Error: Update failed: HTTP 401',
    );
    expect(saidOf('  \n')).toBeNull();
    const long = saidOf(`Error: ${'y'.repeat(500)}`);
    expect(long?.length).toBe(SAID_LIMIT);
    expect(long?.endsWith('…')).toBe(true);
  });
});
