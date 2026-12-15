/**
 * An added account's folder linked to a scratch "own home" the test builds (never a tool's real
 * one): removing the account leaves every file of the own home as it was; the links are made,
 * made again after the tool rewrote a settings file, and a folder from before the links gives its
 * conversations back.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  giveBackOnce,
  KEPT,
  LINK_SPECS,
  LINKED_MARK,
  linkHome,
  ownHomeOf,
  removeAddedHome,
  shareMcpServers,
} from './links';

const folders: string[] = [];

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-links-'));
  folders.push(dir);
  return dir;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Every file under a folder with its text, by relative path (links followed). */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(root, path)] = readFileSync(path, 'utf8');
    }
  };
  walk(root);
  return out;
}

/** A scratch own home of Claude Code, with conversations, skills and settings. */
function ownClaudeHome(root: string): string {
  const own = join(root, 'own', '.claude');
  put(join(own, 'projects', 'C--work', 'a1.jsonl'), '{"first":1}\n');
  put(join(own, 'projects', 'C--work', 'a1', 'tool-results', 'r.txt'), 'result');
  put(join(own, 'skills', 'review', 'SKILL.md'), '# review');
  put(join(own, 'plugins', 'installed.json'), '{}');
  put(join(own, 'backups', '.claude.json.backup'), '{"own":true}');
  put(join(own, 'settings.json'), '{"model":"own"}');
  put(join(own, 'CLAUDE.md'), 'Own instructions');
  put(join(own, 'keybindings.json'), '[]');
  put(join(own, '.credentials.json'), 'stand-in, not a sign-in');
  put(join(own, 'history.jsonl'), 'one\n');
  return own;
}

function isLink(path: string): boolean {
  return lstatSync(path).isSymbolicLink();
}

function sameFile(a: string, b: string): boolean {
  const one = statSync(a, { bigint: true });
  const two = statSync(b, { bigint: true });
  return one.ino === two.ino && one.dev === two.dev;
}

const claude = LINK_SPECS.claude;
if (claude === undefined) throw new Error('no Claude Code links');

describe('removing an added account', () => {
  it('leaves every file of the own home as it was, links removed as links', () => {
    const root = scratch();
    const own = ownClaudeHome(root);
    const accounts = join(root, 'data', 'accounts');
    const folder = join(accounts, 'claude', 'aa11bb22');
    linkHome(claude, own, folder);
    // What the tool writes in the account: its own sign-in, and a turn through the links.
    put(join(folder, '.credentials.json'), 'stand-in of the second sign-in');
    put(join(folder, 'projects', 'C--work', 'b2.jsonl'), '{"second":1}\n');
    // A link deeper inside, among real folders: still only a link.
    mkdirSync(join(folder, KEPT, 'deep'), { recursive: true });
    symlinkSync(own, join(folder, KEPT, 'deep', 'home'), 'junction');
    const before = snapshot(own);
    expect(before[join('projects', 'C--work', 'b2.jsonl')]).toBe('{"second":1}\n');

    removeAddedHome(folder, accounts);

    expect(existsSync(folder)).toBe(false);
    expect(snapshot(own)).toEqual(before);
    expect(readFileSync(join(own, '.credentials.json'), 'utf8')).toBe('stand-in, not a sign-in');
  });

  it('refuses a folder outside the accounts folder, and removes a folder that is a link as a link', () => {
    const root = scratch();
    const own = ownClaudeHome(root);
    const accounts = join(root, 'data', 'accounts');
    mkdirSync(join(accounts, 'claude'), { recursive: true });
    const before = snapshot(own);

    expect(() => removeAddedHome(own, accounts)).toThrow();
    expect(() => removeAddedHome(accounts, accounts)).toThrow();
    expect(() => removeAddedHome(join(accounts, '..', 'own'), accounts)).toThrow();

    const pointing = join(accounts, 'claude', 'cc33dd44');
    symlinkSync(own, pointing, 'junction');
    removeAddedHome(pointing, accounts);
    expect(existsSync(pointing)).toBe(false);
    expect(snapshot(own)).toEqual(before);
  });
});

describe('linking an added account', () => {
  it('links every directory and the settings files, never what is the account own', () => {
    const root = scratch();
    const own = ownClaudeHome(root);
    const folder = join(root, 'data', 'accounts', 'claude', 'aa11bb22');
    linkHome(claude, own, folder);

    for (const name of ['projects', 'skills', 'plugins'])
      expect(isLink(join(folder, name))).toBe(true);
    expect(existsSync(join(folder, 'backups'))).toBe(false);
    expect(existsSync(join(folder, '.credentials.json'))).toBe(false);
    expect(existsSync(join(folder, 'history.jsonl'))).toBe(false);
    for (const name of ['settings.json', 'CLAUDE.md', 'keybindings.json']) {
      expect(sameFile(join(own, name), join(folder, name))).toBe(true);
    }
    // A conversation begun in the added account lands in the own home.
    put(join(folder, 'projects', 'C--work', 'b2.jsonl'), 'x');
    expect(readFileSync(join(own, 'projects', 'C--work', 'b2.jsonl'), 'utf8')).toBe('x');
    expect(existsSync(join(folder, LINKED_MARK))).toBe(true);
  });

  it('joins a settings file again after the tool rewrote it, the newer one winning', () => {
    const root = scratch();
    const own = ownClaudeHome(root);
    const folder = join(root, 'data', 'accounts', 'claude', 'aa11bb22');
    linkHome(claude, own, folder);
    const settings = join(folder, 'settings.json');

    // The tool in the added account writes a new file in place of the link.
    unlinkSync(settings);
    put(settings, '{"model":"added"}');
    const later = new Date(Date.now() + 60_000);
    utimesSync(settings, later, later);
    linkHome(claude, own, folder);
    expect(readFileSync(join(own, 'settings.json'), 'utf8')).toBe('{"model":"added"}');
    expect(sameFile(join(own, 'settings.json'), settings)).toBe(true);

    // The tool in its own home does the same: the own one is newer and wins.
    unlinkSync(join(own, 'settings.json'));
    put(join(own, 'settings.json'), '{"model":"own again"}');
    const latest = new Date(Date.now() + 120_000);
    utimesSync(join(own, 'settings.json'), latest, latest);
    linkHome(claude, own, folder);
    expect(readFileSync(settings, 'utf8')).toBe('{"model":"own again"}');
    expect(sameFile(join(own, 'settings.json'), settings)).toBe(true);

    // A link the person removed is made again; one already right is left alone.
    unlinkSync(join(folder, 'skills'));
    linkHome(claude, own, folder);
    expect(isLink(join(folder, 'skills'))).toBe(true);
  });

  it('takes over a folder from before the links: conversations given back, nothing overwritten', () => {
    const root = scratch();
    const own = ownClaudeHome(root);
    const folder = join(root, 'data', 'accounts', 'claude', 'aa11bb22');
    // What 0.2.1 left: real folders with the account's own conversations and settings.
    put(join(folder, 'projects', 'C--work', 'b2.jsonl'), '{"second":1}\n');
    put(join(folder, 'projects', 'C--other', 'c3.jsonl'), '{"third":1}\n');
    put(join(folder, 'projects', 'C--work', 'a1.jsonl'), '{"same name":1}\n');
    put(join(folder, 'plugins', 'cache.json'), '{"empty home":1}');
    put(join(folder, 'settings.json'), '{"model":"empty home"}');
    put(join(folder, '.credentials.json'), 'stand-in of the second sign-in');
    const ownBefore = snapshot(own);

    linkHome(claude, own, folder);

    expect(readFileSync(join(own, 'projects', 'C--work', 'b2.jsonl'), 'utf8')).toBe(
      '{"second":1}\n',
    );
    expect(readFileSync(join(own, 'projects', 'C--other', 'c3.jsonl'), 'utf8')).toBe(
      '{"third":1}\n',
    );
    // A name that existed stays where it was, beside; the own one is untouched.
    expect(readFileSync(join(own, 'projects', 'C--work', 'a1.jsonl'), 'utf8')).toBe(
      '{"first":1}\n',
    );
    expect(readFileSync(join(folder, KEPT, 'projects', 'C--work', 'a1.jsonl'), 'utf8')).toBe(
      '{"same name":1}\n',
    );
    // The person's own settings win over the empty home's; that one is kept aside.
    expect(readFileSync(join(own, 'settings.json'), 'utf8')).toBe('{"model":"own"}');
    expect(readFileSync(join(folder, KEPT, 'settings.json'), 'utf8')).toBe(
      '{"model":"empty home"}',
    );
    expect(readFileSync(join(folder, KEPT, 'plugins', 'cache.json'), 'utf8')).toBe(
      '{"empty home":1}',
    );
    expect(isLink(join(folder, 'projects'))).toBe(true);
    expect(sameFile(join(own, 'settings.json'), join(folder, 'settings.json'))).toBe(true);
    expect(readFileSync(join(folder, '.credentials.json'), 'utf8')).toBe(
      'stand-in of the second sign-in',
    );
    // Nothing of the own home changed but the two conversations it was given.
    const ownAfter = snapshot(own);
    for (const [path, text] of Object.entries(ownBefore)) expect(ownAfter[path]).toBe(text);
    expect(Object.keys(ownAfter).length).toBe(Object.keys(ownBefore).length + 2);
  });

  it('gives a Grok folder from before the links its conversations back, once', () => {
    const root = scratch();
    const own = join(root, 'own', '.grok');
    put(join(own, 'sessions', 'C%3A%5Cwork', 's1.json'), 'own');
    const folder = join(root, 'data', 'accounts', 'grok', 'ee55ff66');
    put(join(folder, 'sessions', 'C%3A%5Cwork', 's2.json'), 'added');
    put(join(folder, 'auth.json'), 'stand-in of the second sign-in');
    giveBackOnce(['sessions'], own, folder);
    expect(readFileSync(join(own, 'sessions', 'C%3A%5Cwork', 's2.json'), 'utf8')).toBe('added');
    expect(existsSync(join(folder, 'sessions'))).toBe(false);
    expect(readFileSync(join(folder, 'auth.json'), 'utf8')).toBe('stand-in of the second sign-in');
    put(join(folder, 'sessions', 'later.json'), 'after');
    giveBackOnce(['sessions'], own, folder);
    expect(existsSync(join(folder, 'sessions', 'later.json'))).toBe(true);
  });

  it('finds the own home in the variable the person set, else under the profile', () => {
    expect(ownHomeOf(claude, {}, 'C:\\Users\\someone')).toBe(join('C:\\Users\\someone', '.claude'));
    expect(ownHomeOf(claude, { CLAUDE_CONFIG_DIR: 'D:\\claude-home' }, 'C:\\Users\\x')).toBe(
      'D:\\claude-home',
    );
  });

  it("puts the person's MCP servers into the added identity file and nothing else", () => {
    const root = scratch();
    const ownFile = join(root, 'own.json');
    const addedFile = join(root, 'added.json');
    put(ownFile, JSON.stringify({ mcpServers: { docs: { command: 'docs' } }, oauthAccount: 'x' }));
    shareMcpServers(ownFile, addedFile);
    expect(JSON.parse(readFileSync(addedFile, 'utf8'))).toEqual({
      mcpServers: { docs: { command: 'docs' } },
    });
    put(addedFile, JSON.stringify({ oauthAccount: 'y', mcpServers: { old: {} } }));
    shareMcpServers(ownFile, addedFile);
    expect(JSON.parse(readFileSync(addedFile, 'utf8'))).toEqual({
      oauthAccount: 'y',
      mcpServers: { docs: { command: 'docs' } },
    });
    // Half written by the tool: left alone.
    put(addedFile, '{"oauthAccount":');
    shareMcpServers(ownFile, addedFile);
    expect(readFileSync(addedFile, 'utf8')).toBe('{"oauthAccount":');
  });
});
