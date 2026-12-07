/**
 * The command a person runs, in their own terminal, to set a tool up. The app
 * never runs it. Sign-in commands are the ones each tool's own message names;
 * install commands exist only for the installs the app's drivers look for:
 * the npm packages they find (Grok's as its package README writes it, see
 * `src/host/toolUpdates/plans.ts`) and Cursor's own install script, the
 * address the update check reads (`CURSOR_INSTALL`), run the way PowerShell
 * runs a script from an address. A tool with no known command shows its own
 * reason and nothing else.
 */
import type { ProviderStatus } from '../../../shared/sessions';

const INSTALL: Readonly<Record<string, string>> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  codex: 'npm install -g @openai/codex',
  opencode: 'npm install -g opencode-ai',
  grok: 'npm install -g @xai-official/grok',
  cursor: "irm 'https://cursor.com/install?win32=true' | iex",
};

const SIGN_IN: Readonly<Record<string, string>> = {
  claude: 'claude',
  codex: 'codex login',
  cursor: 'agent login',
  grok: 'grok login',
  opencode: 'opencode auth login',
};

/** What to run for this tool now; `null` when it is ready or no command is known. */
export function setupCommand(provider: ProviderStatus): string | null {
  if (provider.state === 'notInstalled') return INSTALL[provider.id] ?? null;
  if (provider.state === 'signedOut') return SIGN_IN[provider.id] ?? null;
  return null;
}
