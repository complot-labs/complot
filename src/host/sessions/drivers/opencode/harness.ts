/**
 * A standalone harness for the OpenCode driver: drives the installed tool
 * without the engine and prints every `DriverEvent` as one JSON line. See
 * `../acp/harness-kit.ts` for the commands.
 *
 *   node src/host/sessions/drivers/opencode/harness.ts probe
 *   node src/host/sessions/drivers/opencode/harness.ts turn --cwd <dir> --prompt "Reply with: ok" --model opencode/big-pickle
 */

import { runHarness } from '../acp/harness-kit.ts';
import { OpenCodeDriver } from './index.ts';
import { openCodeRules } from './rules.ts';

await runHarness(
  {
    name: 'opencode',
    create: (context, start) =>
      new OpenCodeDriver(context, { start, clientVersion: '0.0.0-harness' }),
    rules: openCodeRules,
    wire: 'rpc',
  },
  process.argv.slice(2),
);
