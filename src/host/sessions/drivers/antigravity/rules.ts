/**
 * What the Antigravity harness keeps out of recorded fixtures: the tool list
 * (it names the person's own servers' tools) and anything identifying.
 */

import type { SanitizeRules } from '../acp/sanitize.ts';

export function agyRules(paths: SanitizeRules['paths']): SanitizeRules {
  return {
    paths,
    identifying: new Set(['email', 'hostname', 'username', 'userId', 'accountId', 'project_id']),
    personal: new Set(['tools', 'mcp_servers', 'skills', 'plugins']),
    droppedMethods: new Set(),
  };
}
