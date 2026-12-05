/**
 * The command a person runs, in their own terminal, to set a tool up. The app
 * never runs it. Sign-in commands are the ones each tool's own message names;
 * install commands exist only for the installs the app's drivers look for
 * (the npm packages they find). A tool with no known command shows its own
 * reason and nothing else.
 */
import type { ProviderStatus } from '../../../shared/sessions';

const INSTALL: Readonly<Record<string, string>> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  codex: 'npm install -g @openai/codex',
  opencode: 'npm install -g opencode-ai',
};

const SIGN_IN: Readonly<Record<string, string>> = {
  claude: 'claude',
  codex: 'codex login',
  grok: 'grok login',
  opencode: 'opencode auth login',
};

/** What to run for this tool now; `null` when it is ready or no command is known. */
export function setupCommand(provider: ProviderStatus): string | null {
  if (provider.state === 'notInstalled') return INSTALL[provider.id] ?? null;
  if (provider.state === 'signedOut') return SIGN_IN[provider.id] ?? null;
  return null;
}
