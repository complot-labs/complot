import { describe, expect, it } from 'vitest';
import { parseRemoteUrl } from '../hosting/remotes';
import { classifyGitFailure } from './errors';
import { scrub } from './process';
import { tokenHeaderEnv } from './sync';

describe('credentials stay out of sight', () => {
  it('hands a token to git through environment config, not arguments', () => {
    const env = tokenHeaderEnv('fake-token-value', { GIT_CONFIG_COUNT: '2' });
    expect(Object.keys(env).sort()).toEqual([
      'GIT_CONFIG_COUNT',
      'GIT_CONFIG_KEY_2',
      'GIT_CONFIG_VALUE_2',
    ]);
    expect(env.GIT_CONFIG_COUNT).toBe('3');
    expect(env.GIT_CONFIG_KEY_2).toBe('http.https://github.com/.extraheader');
    const header = env.GIT_CONFIG_VALUE_2 ?? '';
    expect(header.startsWith('AUTHORIZATION: basic ')).toBe(true);
    expect(header.includes('fake-token-value')).toBe(false);
    const decoded = Buffer.from(header.slice('AUTHORIZATION: basic '.length), 'base64').toString(
      'utf8',
    );
    expect(decoded === 'x-access-token:fake-token-value').toBe(true);
  });

  it('masks credentials in git output and error data', () => {
    const text =
      "fatal: Authentication failed for 'https://pat:s3cret@github.com/acme/widgets.git/' token ghp_abcdefghijklmnopqrstuvwxyz0123";
    const masked = scrub(text);
    expect(masked).not.toContain('s3cret');
    expect(masked).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123');
    expect(masked).toContain('https://***@github.com/acme/widgets.git/');
    const error = classifyGitFailure(['push'], 128, text, '');
    expect(JSON.stringify(error.data)).not.toContain('s3cret');
    expect(error.code).toBe('git.auth_failed');
  });

  it('recognizes hosted remotes in every URL form', () => {
    const acme = { host: 'github', owner: 'acme', name: 'widgets' };
    expect(parseRemoteUrl('https://github.com/acme/widgets.git', {})).toEqual(acme);
    expect(parseRemoteUrl('https://pat@github.com/acme/widgets', {})).toEqual(acme);
    expect(parseRemoteUrl('git@github.com:acme/widgets.git', {})).toEqual(acme);
    expect(parseRemoteUrl('ssh://git@github.com/acme/widgets.git', {})).toEqual(acme);
    expect(parseRemoteUrl('git@github.com-work:acme/widgets.git', {})).toEqual(acme);
    expect(parseRemoteUrl('https://gitlab.example.invalid/acme/widgets.git', {})).toBeNull();
    expect(parseRemoteUrl('C:\\remotes\\acme\\widgets.git', {})).toBeNull();
    expect(
      parseRemoteUrl('C:\\remotes\\acme\\widgets.git', {
        COMPLOT_TEST_GITHUB_API: 'http://127.0.0.1:1',
      }),
    ).toEqual(acme);
  });
});
