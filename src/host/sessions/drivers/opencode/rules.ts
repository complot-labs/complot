/**
 * What the OpenCode harness keeps out of recorded fixtures: account and
 * machine details and the person's own setup (servers, commands).
 */

import type { SanitizeRules } from '../acp/sanitize.ts';

export function openCodeRules(paths: SanitizeRules['paths']): SanitizeRules {
  return {
    paths,
    identifying: new Set(['email', 'hostname', 'username', 'userId', 'accountId']),
    personal: new Set(['availableCommands', 'mcpServers']),
    droppedMethods: new Set(),
  };
}
