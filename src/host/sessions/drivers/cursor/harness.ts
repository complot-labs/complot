/**
 * A standalone harness for the Cursor driver: drives the installed agent
 * without the engine and prints every `DriverEvent` as one JSON line. See
 * `../acp/harness-kit.ts` for the commands. A turn needs a signed-in agent
 * (`agent login`); `--record` keeps the wire as a fixture.
 *
 *   node src/host/sessions/drivers/cursor/harness.ts probe
 *   node src/host/sessions/drivers/cursor/harness.ts turn --cwd <dir> --prompt "Reply with: ok" --model <id>
 */

import { runHarness } from '../acp/harness-kit.ts';
import { CursorDriver } from './index.ts';
import { cursorRules } from './rules.ts';

await runHarness(
  {
    name: 'cursor',
    create: (context, start) =>
      new CursorDriver(context, { start, clientVersion: '0.0.0-harness' }),
    rules: cursorRules,
    wire: 'rpc',
  },
  process.argv.slice(2),
);
