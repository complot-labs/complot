/**
 * Development builds only: `COMPLOT_TEST_CLAUDE_REPLAY=<recording.json>` makes the Claude Code
 * driver play recorded sessions (the format of `fixtures/`, see `fixtures.ts`) in place of
 * starting the tool, so the built app can show a Claude Code thread on screen without running
 * Claude Code or spending anyone's quota.
 *
 * - The file holds the sessions (`FixtureSession[]`), or `{ models, sessions }` when it also
 *   carries the model list the tool reported at its start.
 * - Nothing is started: the version is the recording's, the person counts as signed in, and the
 *   driver writes no titles (that would run the executable).
 *
 * Main never forwards `COMPLOT_TEST_*` to a packaged build, and the release build compiles the
 * call out (`createClaudeDriver`).
 */

import { readFileSync } from 'node:fs';
import type { DriverContext, ProviderDriver } from '../../driver';
import { type FixtureSession, replayFactory } from './fixtures';
import type { ClaudeDeps, ClaudeDriver } from './index';

/** The permission modes of the version the fixtures were recorded with (its `--help`). */
const HELP = `Options:
  --permission-mode <mode>  Permission mode to use for the session (choices: "acceptEdits",
                            "auto", "bypassPermissions", "manual", "dontAsk", "plan")`;

interface Recording {
  readonly models: readonly unknown[];
  readonly sessions: readonly FixtureSession[];
}

export function readReplay(file: string): Recording {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as
    | FixtureSession[]
    | { models?: unknown[]; sessions: FixtureSession[] };
  return Array.isArray(parsed)
    ? { models: [], sessions: parsed }
    : { models: parsed.models ?? [], sessions: parsed.sessions };
}

export function replayDeps(recording: Recording): ClaudeDeps {
  const version = recording.sessions[0]?.version ?? '0.0.0';
  return {
    locate: () => ({ found: true, path: 'claude' }),
    run: async (_executable, args) => {
      if (args[0] === '--version') {
        return { code: 0, stdout: `${version} (Claude Code)\n`, stderr: '' };
      }
      if (args[0] === '--help') return { code: 0, stdout: HELP, stderr: '' };
      // `auth status --json`: signed in, no account named.
      return {
        code: 0,
        stdout: JSON.stringify({
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
        }),
        stderr: '',
      };
    },
    loadSdk: async () => ({
      query: replayFactory(recording.sessions, undefined, recording.models),
      resolveSettings: async () => ({ effective: {} }),
    }),
  };
}

/** The driver over a recording, without the writing that would start the tool. */
export function replayedClaudeDriver(
  Driver: new (context: DriverContext, deps: ClaudeDeps) => ClaudeDriver,
  context: DriverContext,
  file: string,
): ProviderDriver {
  const driver = new Driver(context, replayDeps(readReplay(file)));
  return {
    id: driver.id,
    name: driver.name,
    probe: () => driver.probe(),
    controls: (values) => driver.controls(values),
    open: (options) => driver.open(options),
    limits: () => driver.limits(),
    dispose: () => driver.dispose(),
  };
}
