import type { ProviderStatus } from '../../../../shared/sessions';
import { setupCommand } from '../../onboarding/commands';

/**
 * A tool's mark in Settings: 14 px inside its 16 px slot, in every row and heading (design §3),
 * as in the composer's control. One size per kind of place.
 */
export const MARK = 14;

/**
 * What a tool's card says under its name. A tool that is not ready for a
 * reason it can name (signed out, not supported) keeps its own words: they
 * say what to do. A tool whose check failed gets the app's words for that,
 * with "Check again" beside them; what the tool reported (often only an exit
 * code) stays for the tooltip, never alone on the card.
 */
export type ToolNote =
  | { readonly kind: 'reason'; readonly text: string }
  | { readonly kind: 'failed'; readonly detail: string | null };

export function toolNote(provider: ProviderStatus): ToolNote | null {
  switch (provider.state) {
    case 'ready':
    case 'notInstalled':
    // Being looked at: its badge says so, and what it finds fills in.
    case 'checking':
      return null;
    case 'error':
      return { kind: 'failed', detail: provider.reason };
    default:
      return provider.reason === null ? null : { kind: 'reason', text: provider.reason };
  }
}

/** What a row under "N tools not installed" says: the heading already says they are not. */
export type MissingStep =
  | { readonly kind: 'command'; readonly command: string }
  | { readonly kind: 'reason'; readonly text: string };

/**
 * The command that installs the tool, as its maker documents it. When the person set their own
 * path for it, the tool's line instead (it names that path). A tool with no known command says
 * nothing more than its name: "Install it" would only repeat the heading.
 */
export function missingStep(provider: ProviderStatus, ownPath: boolean): MissingStep | null {
  if (ownPath) return provider.reason === null ? null : { kind: 'reason', text: provider.reason };
  const command = setupCommand(provider);
  return command === null ? null : { kind: 'command', command };
}
