import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import { cleanListing, type ListingRunner, toolAppsListing } from './apps';

/**
 * The tools' own `mcp list` as they really print it (captured once from the
 * installed versions, names and addresses replaced): what the person sees must
 * be the tool's text, readable, with secrets hidden and nothing else.
 */

const ESC = '\u001b';

/** OpenCode 1.19.0 colors its listing even when it is not a terminal. */
const OPENCODE = `${ESC}[90m┌${ESC}[39m  MCP Servers\n${ESC}[90m│${ESC}[39m\n${ESC}[33m▲${ESC}[39m  No MCP servers configured\n${ESC}[90m│${ESC}[39m\n${ESC}[90m└${ESC}[39m  Add servers with: opencode mcp add\n\n${ESC}[0m\r\n`;

/** Codex 0.172.0 prints two tables; it masks environment values itself. */
const CODEX = [
  'Name     Command   Args  Env                                                     Cwd  Status   Auth       ',
  'tools    node.exe  -     BROWSER_USE_AVAILABLE_BACKENDS_FOR_THE_APP=*****, MODE=*****  -    enabled  Unsupported',
  '',
  'Name     Url                        Bearer Token Env Var  Status   Auth       ',
  'local    http://127.0.0.1:8080/mcp  -                     enabled  Unknown    ',
  '',
].join('\n');

/** Claude 2.1.337 checks each server and words the failures itself. */
const CLAUDE = [
  'Checking MCP server health…',
  '',
  'notes: https://notes.example/mcp (HTTP) - ✘ Failed to connect — Server rejected the configured Authorization header (HTTP 401). Check that the token is valid for this MCP endpoint.',
  'tasks: https://tasks.example/mcp?api_key=abc123def (HTTP) - ✔ Connected',
  'home: C:\\tools\\home.exe API_KEY=s3cret-value - ✔ Connected',
  'mail: person@example.com - ! Needs authentication',
  'raw: Authorization: Bearer abcdefghij0123456789 - ✔ Connected',
  'long: 9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c - ✔ Connected',
  '',
].join('\n');

function provider(id: string, path: string): ProviderStatus {
  return { id, path } as unknown as ProviderStatus;
}

describe('tool apps listing', () => {
  it('shows the tool’s own text without its terminal colors', () => {
    expect(cleanListing(OPENCODE)).toBe(
      '┌  MCP Servers\n│\n▲  No MCP servers configured\n│\n└  Add servers with: opencode mcp add\n',
    );
  });

  it('hides secrets and leaves the tool’s headers, names and words alone', () => {
    const codex = cleanListing(CODEX);
    expect(codex).toContain('Bearer Token Env Var');
    expect(codex).toContain('BROWSER_USE_AVAILABLE_BACKENDS_FOR_THE_APP=*****');
    expect(codex).not.toContain('[hidden]');

    const claude = cleanListing(CLAUDE);
    expect(claude).toContain('Check that the token is valid for this MCP endpoint.');
    expect(claude).toContain('api_key=[hidden]');
    expect(claude).not.toContain('abc123def');
    expect(claude).toContain('API_KEY=[hidden]');
    expect(claude).not.toContain('s3cret-value');
    expect(claude).toContain('p…@example.com');
    expect(claude).toContain('Bearer [hidden]');
    expect(claude).not.toContain('abcdefghij0123456789');
    expect(claude).not.toContain('9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c');
  });

  it('runs the executable’s own listing, from an empty folder, and names it as the tool does', async () => {
    const calls: { args: readonly string[]; cwd: string; empty: boolean }[] = [];
    const runner: ListingRunner = async (_path, args, cwd) => {
      calls.push({ args, cwd, empty: readdirSync(cwd).length === 0 });
      return args.includes('--help')
        ? {
            ok: true,
            output: 'Usage: agy.EXE mcp <subcommand>\n  list     List all configured MCP servers\n',
          }
        : { ok: true, output: OPENCODE };
    };
    const listing = await toolAppsListing(
      provider('antigravity', 'C:\\Users\\someone\\AppData\\Local\\agy\\bin\\agy.EXE'),
      runner,
    );
    expect(listing).toMatchObject({
      providerId: 'antigravity',
      command: 'agy mcp list',
      unavailable: null,
    });
    expect(listing.output).not.toContain(ESC);
    expect(calls.map((call) => call.args)).toEqual([
      ['mcp', '--help'],
      ['mcp', 'list'],
    ]);
    // A folder no tool trusts: no project's servers are read or started.
    expect(calls.every((call) => call.empty)).toBe(true);
    expect(existsSync(calls[0]?.cwd ?? '')).toBe(false);
  });

  it('says why when the tool has no listing or starts through a launcher', async () => {
    const none: ListingRunner = async () => ({ ok: true, output: 'Usage: tool mcp add\n' });
    expect((await toolAppsListing(provider('grok', 'C:\\bin\\grok.exe'), none)).unavailable).toBe(
      'This version of the tool has no command that lists its apps',
    );
    expect((await toolAppsListing(provider('grok', 'C:\\bin\\grok.cmd'), none)).unavailable).toBe(
      'This tool starts through a launcher; run its own "mcp list" in a terminal',
    );
  });
});
