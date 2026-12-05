/**
 * A standalone harness for the Grok driver: drives the installed tool without
 * the engine and prints every `DriverEvent` as one JSON line. See
 * `../acp/harness-kit.ts` for the commands.
 *
 *   node src/host/sessions/drivers/grok/harness.ts probe
 *   node src/host/sessions/drivers/grok/harness.ts turn --cwd <dir> --prompt "Reply with: ok" --model grok-4.5 --effort low
 */

import { runHarness } from '../acp/harness-kit.ts';
import { GrokDriver } from './index.ts';
import { grokRules } from './rules.ts';

await runHarness(
  {
    name: 'grok',
    create: (context, start) => new GrokDriver(context, { start, clientVersion: '0.0.0-harness' }),
    rules: grokRules,
    wire: 'rpc',
  },
  process.argv.slice(2),
);
