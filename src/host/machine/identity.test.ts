import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitService, type Sandbox, sandbox, type TestService } from '../git/testing/sandbox';
import { identityText, readIdentity, writeIdentity } from './identity';

/**
 * The global identity, against a config file of the test's own: the sandbox
 * points GIT_CONFIG_GLOBAL at it, so the person's real config is never read
 * or written.
 */
describe('the global Git identity', () => {
  let box: Sandbox;
  let test: TestService;
  const config = (): string => readFileSync(join(box.dir, 'gitconfig'), 'utf8');

  beforeEach(() => {
    box = sandbox();
    test = gitService(box);
  });
  afterEach(() => {
    test.close();
    box.cleanup();
  });

  it('runs against the config file the environment names, not the real one', () => {
    expect(box.env.GIT_CONFIG_GLOBAL).toBe(join(box.dir, 'gitconfig'));
    expect(box.env.GIT_CONFIG_NOSYSTEM).toBe('1');
  });

  it('reads the name and the email', async () => {
    const git = await test.service.git();
    expect(await readIdentity(git, box.dir)).toEqual({
      available: true,
      name: 'Test Person',
      email: 'person@example.invalid',
    });
  });

  it('writes one entry and leaves the other', async () => {
    const git = await test.service.git();
    await writeIdentity(git, box.dir, { name: 'Another Person' });
    expect(await readIdentity(git, box.dir)).toEqual({
      available: true,
      name: 'Another Person',
      email: 'person@example.invalid',
    });
    expect(config()).toContain('Another Person');
  });

  it('removes an entry given an empty text, and says so as null', async () => {
    const git = await test.service.git();
    await writeIdentity(git, box.dir, { email: '' });
    expect((await readIdentity(git, box.dir)).email).toBeNull();
    // Removing what is not there is not an error.
    await writeIdentity(git, box.dir, { email: '' });
    expect((await readIdentity(git, box.dir)).name).toBe('Test Person');
  });

  it('keeps a value that looks like an option as a value', async () => {
    const git = await test.service.git();
    await writeIdentity(git, box.dir, { name: '--unset-all' });
    expect((await readIdentity(git, box.dir)).name).toBe('--unset-all');
    expect((await readIdentity(git, box.dir)).email).toBe('person@example.invalid');
  });

  it('refuses anything that is not one line of text', () => {
    expect(identityText(undefined, 'name')).toBeUndefined();
    expect(identityText('  Ada  ', 'name')).toBe('Ada');
    expect(() => identityText(7, 'name')).toThrow();
    expect(() => identityText('two\nlines', 'name')).toThrow();
    expect(() => identityText('x'.repeat(201), 'name')).toThrow();
  });
});
