import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ownSetup } from './own-setup';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A configuration folder of the test's own, with this settings file (or none). */
function config(settings?: unknown): string {
  const folder = mkdtempSync(join(tmpdir(), 'complot-setup-'));
  folders.push(folder);
  if (settings !== undefined) {
    const text = typeof settings === 'string' ? settings : JSON.stringify(settings);
    writeFileSync(join(folder, 'settings.json'), text, 'utf8');
  }
  return folder;
}
const HOME = 'C:\\Users\\Ana (home)';

describe('a session without the person’s setup', () => {
  it('leaves the home folder’s source out and keeps the folder it works in', async () => {
    const setup = await ownSetup(config(), HOME);
    expect(setup?.settingSources).toEqual(['project', 'local']);
    expect(setup?.settings.disableClaudeAiConnectors).toBe(true);
    expect(setup?.settings).not.toHaveProperty('permissions');
    // The notes of a folder the person gave it load; the global ones do not come in as a parent's.
    expect(setup?.env).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' });
    expect(setup?.settings.claudeMdExcludes).toContain('C:/Users/Ana ?home?/.claude/CLAUDE.md');
  });

  it('carries every rule that restricts, and none that allows', async () => {
    const permissions = {
      deny: ['Bash(rm *)', 'Read(~/.ssh/**)', 'Read(//c/secrets/**)', 'WebFetch'],
      ask: ['Bash(git push *)'],
      disableBypassPermissionsMode: 'disable',
      blockWritesOutsideWorkingDirectories: true,
    };
    const setup = await ownSetup(
      config({
        permissions: {
          ...permissions,
          allow: ['Bash(npm *)'],
          additionalDirectories: ['C:/all'],
          defaultMode: 'acceptEdits',
        },
        hooks: { PreToolUse: [] },
        enabledPlugins: { 'one@market': true },
        cleanupPeriodDays: 3650,
      }),
      HOME,
    );
    expect(setup?.settings.permissions).toEqual(permissions);
    expect(setup?.settings).not.toHaveProperty('hooks');
    expect(setup?.settings).not.toHaveProperty('enabledPlugins');
    expect(setup?.settings.cleanupPeriodDays).toBe(3650);
  });

  it('carries the hooks that can refuse a step, and leaves the others out', async () => {
    const guard = [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard.cmd' }] }];
    const other = [{ hooks: [{ type: 'command', command: 'say.cmd' }] }];
    const setup = await ownSetup(
      config({
        hooks: { PreToolUse: guard, PermissionRequest: guard, SessionStart: other, Stop: other },
      }),
      HOME,
    );
    expect(setup?.settings.hooks).toEqual({ PreToolUse: guard, PermissionRequest: guard });
    expect(await ownSetup(config({ hooks: { PreToolUse: 'guard.cmd' } }), HOME)).toBeNull();
  });

  it.each([
    ['a key helper', { apiKeyHelper: 'get-key' }],
    ['the service in its environment', { env: { ANTHROPIC_BASE_URL: 'https://gateway.example' } }],
    ['a cloud’s sign-in', { awsAuthRefresh: 'aws sso login' }],
    ['a proxy', { env: { HTTPS_PROXY: 'http://proxy.example' } }],
    ['a sandbox', { sandbox: { enabled: true } }],
    ['rules for the automatic mode', { autoMode: { soft_deny: ['x'] } }],
    ['a rule anchored at the file', { permissions: { deny: ['Read(/secrets/**)'] } }],
    ['a permission this does not know', { permissions: { somethingNew: true } }],
    ['a file that does not read', '{ "permissions": '],
    ['rules too long to pass on', { permissions: { deny: Array(900).fill('Bash(rm -rf *)') } }],
  ])('keeps the person’s setup with %s', async (_what, settings) => {
    expect(await ownSetup(config(settings), HOME)).toBeNull();
  });

  it('does not mind an environment that says nothing of the service', async () => {
    expect(await ownSetup(config({ env: { EDITOR: 'code' } }), HOME)).not.toBeNull();
  });
});
