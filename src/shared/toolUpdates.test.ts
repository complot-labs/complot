import { describe, expect, it } from 'vitest';
import { isNewerVersion, versionIn } from './toolUpdates';

describe('tool versions', () => {
  it('compares numbers as numbers, at any length', () => {
    expect(isNewerVersion('2.4.5', '2.3.2')).toBe(true);
    expect(isNewerVersion('2.3.2', '2.4.5')).toBe(false);
    expect(isNewerVersion('0.174.0', '0.172.0')).toBe(true);
    expect(isNewerVersion('1.10.0', '1.9.9')).toBe(true);
    expect(isNewerVersion('2.1.337', '2.1.337')).toBe(false);
    expect(isNewerVersion('1.2', '1.2.0')).toBe(false);
    expect(isNewerVersion('1.2.0.1', '1.2.0')).toBe(true);
    expect(isNewerVersion('v1.5.25', '1.4.4')).toBe(true);
  });

  it('puts a pre-release below its release, and orders pre-releases part by part', () => {
    expect(isNewerVersion('1.0.0', '1.0.0-rc.1')).toBe(true);
    expect(isNewerVersion('1.0.0-rc.1', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.0.0-alpha.2', '1.0.0-alpha.1')).toBe(true);
    expect(isNewerVersion('1.0.0-alpha.10', '1.0.0-alpha.9')).toBe(true);
    expect(isNewerVersion('1.0.0-beta', '1.0.0-alpha.9')).toBe(true);
    expect(isNewerVersion('1.0.0-alpha.1', '1.0.0-alpha')).toBe(true);
    expect(isNewerVersion('1.0.0-alpha', '1.0.0-alpha.1')).toBe(false);
    // Numbers sort below words.
    expect(isNewerVersion('1.0.0-alpha', '1.0.0-1')).toBe(true);
    expect(isNewerVersion('0.1.151-alpha.2', '0.1.150')).toBe(true);
  });

  it('ignores build metadata', () => {
    expect(isNewerVersion('1.2.3+build.9', '1.2.3+build.1')).toBe(false);
    expect(isNewerVersion('1.2.4+linux', '1.2.3')).toBe(true);
  });

  it('compares a dated version by its date only: the build after it has no order', () => {
    expect(isNewerVersion('2026.12.04-3564be9', '2026.09.02-c22c1a3')).toBe(true);
    expect(isNewerVersion('2026.09.02-c22c1a3', '2026.12.04-3564be9')).toBe(false);
    expect(isNewerVersion('2026.09.02-fffffff', '2026.09.02-c22c1a3')).toBe(false);
    expect(isNewerVersion('2026.10.1-aaaaaaa', '2026.9.30-bbbbbbb')).toBe(true);
  });

  it('never claims an update it cannot read', () => {
    expect(isNewerVersion('latest', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.0.0', 'unknown')).toBe(false);
    expect(isNewerVersion('', '')).toBe(false);
    expect(isNewerVersion('2.0.0 (Claude Code)', '1.0.0')).toBe(false);
  });

  it('finds the version in what a tool prints', () => {
    expect(versionIn('2.1.337 (Claude Code)')).toBe('2.1.337');
    expect(versionIn('codex-cli 0.172.0')).toBe('0.172.0');
    expect(versionIn('2026.09.02-c22c1a3')).toBe('2026.09.02-c22c1a3');
    expect(versionIn('grok 1.0.96\r\n')).toBe('1.0.96');
    expect(versionIn('v1.4.4')).toBe('1.4.4');
    expect(versionIn('1.0.106-alpha.3')).toBe('1.0.106-alpha.3');
    expect(versionIn('1.2.3+build.5')).toBe('1.2.3+build.5');
    expect(versionIn('no version here')).toBeNull();
  });
});
