import type { ProviderStatus } from '../../../../shared/sessions';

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
      return null;
    case 'error':
      return { kind: 'failed', detail: provider.reason };
    default:
      return provider.reason === null ? null : { kind: 'reason', text: provider.reason };
  }
}
