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
      ['git', true],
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
