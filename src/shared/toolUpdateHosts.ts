/**
 * The hosts the tool update check reads, and nothing else: one address per tool that is
 * installed (Grok's build and its checksum come from x.ai too; OpenCode 2 is on npm). Its own
 * module, with no imports, so `scripts/package-check.ts` can name them.
 */
export const TOOL_UPDATE_HOSTS = [
  'registry.npmjs.org',
  'downloads.claude.ai',
  'antigravity-cli-auto-updater-974169037036.us-central1.run.app',
  'cursor.com',
  'x.ai',
] as const;
