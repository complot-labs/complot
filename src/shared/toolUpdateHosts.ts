/**
 * The hosts the tool update check reads, and nothing else: one address per tool that is
 * installed. Its own module, with no imports, so `scripts/package-check.ts` can name them.
 */
export const TOOL_UPDATE_HOSTS = [
  'registry.npmjs.org',
  'downloads.claude.ai',
  'antigravity-cli-auto-updater-974169037036.us-central1.run.app',
  'cursor.com',
] as const;
