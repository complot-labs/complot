/**
 * A standalone harness for the Antigravity driver: drives the installed `agy`
 * without the engine and prints every `DriverEvent` as one JSON line. See
 * `../acp/harness-kit.ts` for the commands.
 *
 *   node src/host/sessions/drivers/antigravity/harness.ts probe
 *   node src/host/sessions/drivers/antigravity/harness.ts turn --cwd <dir> --prompt "Reply with: ok" --model gemini-4-neon-low
 */

import { runHarness } from '../acp/harness-kit.ts';
import { AgyDriver } from './index.ts';
import { agyRules } from './rules.ts';

await runHarness(
  {
    name: 'antigravity',
    create: (context, start) => new AgyDriver(context, { start }),
    rules: agyRules,
    wire: 'events',
  },
  process.argv.slice(2),
);
