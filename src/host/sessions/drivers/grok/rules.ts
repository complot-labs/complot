/**
 * What the Grok harness keeps out of recorded fixtures: account and machine
 * details, the person's own setup (servers, hooks, commands) and Grok's
 * notices about it.
 */

import type { SanitizeRules } from '../acp/sanitize.ts';

export function grokRules(paths: SanitizeRules['paths']): SanitizeRules {
  return {
    paths,
    identifying: new Set([
      'hostname',
      'agentId',
      'agentInstanceId',
      'subscription_tier_display',
      'email',
      'userId',
      'teamId',
      'workflowPath',
      'signature',
    ]),
    personal: new Set([
      'availableCommands',
      // Tool lists name the person's own servers' tools.
      'tools',
      'mcpServers',
      'announcements',
      'tips',
      'campaigns',
      'slash_command_tags',
      'codebaseIndexed',
      'x.ai/capabilities',
      'x.ai/hooks',
    ]),
    droppedMethods: new Set([
      '_x.ai/announcements/update',
      '_x.ai/mcp/servers_updated',
      '_x.ai/mcp/server_status',
      '_x.ai/mcp/init_progress',
      '_x.ai/mcp_initialized',
      '_x.ai/session/setup',
      '_x.ai/fs/index',
      '_x.ai/fs/index/delta',
      '_x.ai/fs_notify',
    ]),
    // The person's own hooks (their names and failures) say nothing about the driver.
    drop: (message) => {
      const params = message.params as { update?: { sessionUpdate?: unknown } } | undefined;
      const kind = params?.update?.sessionUpdate;
      return typeof kind === 'string' && kind.startsWith('hook_');
    },
  };
}
