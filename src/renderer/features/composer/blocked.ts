/**
 * Why a tool cannot be used right now, and the one action that mends it (it
 * opens Settings › Accounts at that tool). The composer says it in place of
 * the field; the usage popover says it for a tool that is not ready.
 */
import type { ProviderStatus } from '../../../shared/sessions';
import type { composerStrings } from './strings';

type Words = (typeof composerStrings)['en'];

export function notReadyWords(
  provider: ProviderStatus | null,
  s: Words,
): { readonly reason: string; readonly action: string } {
  const reason =
    provider === null
      ? s.noTool
      : (provider.reason ??
        (provider.state === 'signedOut'
          ? s.signedOut(provider.name)
          : provider.state === 'notInstalled'
            ? s.notInstalled(provider.name)
            : provider.state === 'unsupported'
              ? s.unsupported(provider.name)
              : s.toolError(provider.name)));
  const action =
    provider === null || provider.state === 'notInstalled'
      ? s.setUp
      : provider.state === 'signedOut'
        ? s.signIn
        : s.openSettings;
  return { reason, action };
}
