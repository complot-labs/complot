/**
 * What the Cursor harness keeps out of recorded fixtures: account and machine
 * details and the person's own setup (servers, commands).
 */

import type { SanitizeRules } from '../acp/sanitize.ts';

export function cursorRules(paths: SanitizeRules['paths']): SanitizeRules {
  return {
    paths,
    identifying: new Set(['email', 'hostname', 'username', 'userId', 'accountId', 'teamId']),
    personal: new Set(['availableCommands', 'mcpServers']),
    droppedMethods: new Set(),
  };
}
