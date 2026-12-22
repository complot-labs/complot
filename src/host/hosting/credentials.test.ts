import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Sandbox, sandbox } from '../git/testing/sandbox';
import { createCredentialSources } from './credentials';

/**
 * The sanctioned credential calls, exercised for real against stand-ins:
 * `git credential fill` runs with the sandbox's own config, whose helper
 * answers a fake value; `gh auth token` is a small script. No real
 * credential store is consulted.
 */

const boxes: Sandbox[] = [];
afterEach(() => {
  for (const box of boxes.splice(0)) box.cleanup();
});

function setup(): Sandbox {
  const box = sandbox();
  boxes.push(box);
  return box;
}

describe('credential sources', { timeout: 30_000 }, () => {
  it('asks git through credential fill, using only the configured helper', async () => {
    const box = setup();
    const configFile = box.env.GIT_CONFIG_GLOBAL ?? '';
    const sources = createCredentialSources({ gitPath: async () => 'git', env: box.env, gh: null });
    // Compared, never printed: an assertion diff must not show a credential.
    expect((await sources.read('git')) === null).toBe(true);

    appendFileSync(
      configFile,
      '[credential]\n\thelper = "!f() { test \\"$1\\" = get && echo username=x-access-token && echo password=fake-value-for-tests; }; f"\n',
    );
    expect((await sources.read('git')) === 'fake-value-for-tests').toBe(true);
  });

  it('signs in in the browser through the manager Git is set up with, and keeps it on its word', async () => {
    const box = setup();
    const configFile = box.env.GIT_CONFIG_GLOBAL ?? '';
    const sources = createCredentialSources({ gitPath: async () => 'git', env: box.env, gh: null });
    const never = new AbortController().signal;
    const gitRow = async () => (await sources.sources()).find((item) => item.source === 'git');
    // Without a helper Git keeps no sign-in at all: it is not a way to connect here.
    expect(await gitRow()).toMatchObject({ available: false, browser: false });
    expect((await sources.signIn(never, null)) === null).toBe(true);

    // A stand-in with the manager's name: it holds one value in a file, and `get` answers with
    // a new one only when it may ask the person, in the browser.
    const store = join(box.dir, 'held.txt').replaceAll('\\', '/');
    const helper = join(box.dir, 'git-credential-manager');
    writeFileSync(
      helper,
      [
        '#!/bin/sh',
        `store='${store}'`,
        'input=$(cat)',
        'case "$1" in',
        '  get)',
        '    if [ -f "$store" ]; then echo username=mora; echo "password=$(cat "$store")"; exit 0; fi',
        '    [ "$GCM_INTERACTIVE" = never ] && exit 1',
        '    [ "$GCM_GITHUB_AUTHMODES" = browser ] || exit 1',
        '    echo username=mora; echo password=fake-from-the-browser ;;',
        '  store) printf %s "$input" | sed -n "s/^password=//p" > "$store" ;;',
        '  erase) rm -f "$store" ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    appendFileSync(configFile, `[credential]\n\thelper = "${helper.replaceAll('\\', '/')}"\n`);
    expect(await gitRow()).toMatchObject({ available: true, browser: true });
    expect((await sources.read('git')) === null).toBe(true);

    writeFileSync(store, 'fake-expired');
    // Something else Git holds is left alone: only the refused one gives way to the browser.
    const other = await sources.signIn(never, 'fake-another');
    expect(other?.token === 'fake-expired').toBe(true);
    const signed = await sources.signIn(never, 'fake-expired');
    expect(signed?.token === 'fake-from-the-browser').toBe(true);
    expect((await sources.read('git')) === null).toBe(true);
    await signed?.keep();
    expect((await sources.read('git')) === 'fake-from-the-browser').toBe(true);
    // Some fifteen runs of git and its helper, one after the other: slow on a busy computer.
  }, 180_000);

  it('asks the gh CLI for its token and reports when it is missing', async () => {
    const box = setup();
    const script = join(box.dir, 'gh-stand-in.mjs');
    writeFileSync(
      script,
      "const args = process.argv.slice(2);\nif (args.join(' ') === 'auth token --hostname github.com' && process.env.GH_PROMPT_DISABLED === '1') console.log('fake-gh-value');\nelse process.exit(1);\n",
    );
    const present = createCredentialSources({
      gitPath: async () => 'git',
      env: box.env,
      gh: { file: process.execPath, args: [script] },
    });
    expect((await present.read('gh')) === 'fake-gh-value').toBe(true);
    expect((await present.sources()).map((item) => [item.source, item.available])).toEqual([
      ['gh', true],
      ['git', false],
      ['token', true],
    ]);

    const missing = createCredentialSources({ gitPath: async () => null, env: box.env, gh: null });
    expect((await missing.read('gh')) === null).toBe(true);
    expect((await missing.read('git')) === null).toBe(true);
    const listed = await missing.sources();
    expect(listed.find((item) => item.source === 'gh')).toMatchObject({
      available: false,
      reason: expect.stringContaining('not installed'),
    });
    expect(listed.find((item) => item.source === 'git')).toMatchObject({ available: false });
  });
});
