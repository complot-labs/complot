/**
 * The development switches: environment variables that make a build behave as a test needs
 * (a stand-in tool, recorded conversations, fixtures). None may work in the installable app.
 * Each is either compiled out of the release build (`--mode package`), so its name is not in
 * the archive at all, or proven inert there:
 *
 * - read by the host or the speech process: main hands those processes its environment without
 *   any `COMPLOT_TEST_*` variable when the app is packaged (`allowTestHooks: !app.isPackaged`
 *   in `src/main/index.ts` and `src/main/voice/index.ts`, the filter in their supervisors);
 * - read by main itself: right beside a test of `app.isPackaged` that turns it off.
 *
 * A name found in the archive that is not listed here fails the check: a new switch is listed
 * with how it stays out of the installable app before it can ship.
 */

export interface DevSwitch {
  readonly name: string;
  /** `absent`: compiled out; `inert`: in the archive, and kept from working (see above). */
  readonly packaged: 'absent' | 'inert';
  /** Where it is read, for the person reading a failure. */
  readonly where: string;
}

export const DEV_SWITCHES: readonly DevSwitch[] = [
  { name: 'COMPLOT_DEMO_DRIVER', packaged: 'absent', where: 'the demo tool (sessions/drivers)' },
  {
    name: 'COMPLOT_TEST_DEMO_CALLS',
    packaged: 'absent',
    where: 'the demo tool (sessions/drivers/demo)',
  },
  {
    name: 'COMPLOT_TEST_DEMO_PACE_MS',
    packaged: 'absent',
    where: 'the demo tool (sessions/drivers/demo)',
  },
  {
    name: 'COMPLOT_TEST_DEMO_STREAMS',
    packaged: 'absent',
    where: 'the demo tool, a recorded answer played back (sessions/drivers/demo/recorded.ts)',
  },
  {
    name: 'COMPLOT_TEST_DEMO_REACH',
    packaged: 'absent',
    where: 'the demo tool (sessions/drivers/demo)',
  },
  {
    name: 'COMPLOT_TEST_STAND_INS',
    packaged: 'absent',
    where: 'the demo tool standing in for named tools (sessions/drivers/demo/stand-ins.ts)',
  },
  {
    name: 'COMPLOT_DEV_PAGES',
    packaged: 'absent',
    where:
      'a build-time constant of the renderer (the development pages), false in the release build',
  },
  {
    name: 'COMPLOT_DEV_DEFAULT_DATA',
    packaged: 'inert',
    where: 'main, the data folder of a development start (src/main/data-dir.ts)',
  },
  { name: 'COMPLOT_TEST_CODEX_REPLAY', packaged: 'absent', where: 'drivers/codex/dev-replay.ts' },
  { name: 'COMPLOT_TEST_CLAUDE_REPLAY', packaged: 'absent', where: 'drivers/claude/dev-replay.ts' },
  { name: 'COMPLOT_TEST_SIGNIN_FILE', packaged: 'inert', where: 'host/agents' },
  { name: 'COMPLOT_TEST_STEPS', packaged: 'inert', where: 'host/agents (test-hooks.ts)' },
  { name: 'COMPLOT_TEST_PERMISSIONS', packaged: 'inert', where: 'host/agents (test-hooks.ts)' },
  { name: 'COMPLOT_TEST_POINTER', packaged: 'inert', where: 'host/agents (test-hooks.ts)' },
  { name: 'COMPLOT_TEST_APP_ADDRESSES', packaged: 'inert', where: 'host/agents' },
  { name: 'COMPLOT_TEST_SIGN_IN', packaged: 'inert', where: 'host/accounts (test-hooks.ts)' },
  { name: 'COMPLOT_TEST_SITE_ADDRESSES', packaged: 'inert', where: 'host/agents' },
  { name: 'COMPLOT_TEST_AGENTS_LIVE', packaged: 'inert', where: 'host/agents/test-hooks.ts' },
  { name: 'COMPLOT_TEST_AGENTS_CLEAR', packaged: 'inert', where: 'host/agents/test-hooks.ts' },
  { name: 'COMPLOT_TEST_CHIEF_LIVE', packaged: 'inert', where: 'host/agents/test-hooks.ts' },
  { name: 'COMPLOT_TEST_ASK_WAIT_MS', packaged: 'inert', where: 'host/agents/test-hooks.ts' },
  { name: 'COMPLOT_TEST_CHIEF_WAITS', packaged: 'inert', where: 'host/agents' },
  { name: 'COMPLOT_TEST_PRESENCE', packaged: 'inert', where: 'host/agents (presenceTest)' },
  { name: 'COMPLOT_TEST_WATCH_PACE', packaged: 'inert', where: 'host/agents' },
  { name: 'COMPLOT_TEST_TOOL_GRANTS', packaged: 'inert', where: 'host/browser/test-hooks.ts' },
  { name: 'COMPLOT_TEST_TOOL_DIR', packaged: 'inert', where: 'host/browser/test-hooks.ts' },
  { name: 'COMPLOT_TEST_LIVE_TURN', packaged: 'inert', where: 'host/browser/test-hooks.ts' },
  { name: 'COMPLOT_TEST_PANEL', packaged: 'inert', where: 'host/browser/test-hooks.ts' },
  { name: 'COMPLOT_TEST_FILE_ROOTS', packaged: 'inert', where: 'host/files' },
  { name: 'COMPLOT_TEST_GITHUB_API', packaged: 'inert', where: 'host/hosting' },
  { name: 'COMPLOT_TEST_SETTINGS', packaged: 'inert', where: 'host/kernel' },
  { name: 'COMPLOT_TEST_NOTIFY', packaged: 'inert', where: 'host/notify and main' },
  { name: 'COMPLOT_TEST_SCAN_ROOTS', packaged: 'inert', where: 'host/onboarding' },
  { name: 'COMPLOT_TEST_BUSY', packaged: 'inert', where: 'host/system' },
  { name: 'COMPLOT_TEST_TOOL_UPDATES', packaged: 'inert', where: 'host/toolUpdates' },
  { name: 'COMPLOT_TEST_UPDATE_FEED', packaged: 'inert', where: 'main/updates' },
  { name: 'COMPLOT_TEST_UPDATE_DRY', packaged: 'inert', where: 'main/updates' },
  { name: 'COMPLOT_TEST_FAKE_MIC', packaged: 'inert', where: 'main/voice' },
  { name: 'COMPLOT_TEST_SCALE', packaged: 'inert', where: 'main/main-window' },
  { name: 'COMPLOT_TEST_POWER', packaged: 'inert', where: 'main/index (main/power.ts)' },
  {
    name: 'COMPLOT_TEST_SILENCE_MS',
    packaged: 'inert',
    where: 'host/sessions/drivers/acp/silence.ts',
  },
  { name: 'COMPLOT_TEST_POCKET_ADDRESS', packaged: 'absent', where: 'host/pocket/test-hooks.ts' },
  { name: 'COMPLOT_TEST_POCKET_PAGES', packaged: 'absent', where: 'host/pocket/test-hooks.ts' },
  { name: 'COMPLOT_TEST_TAILSCALE', packaged: 'absent', where: 'host/pocket/test-hooks.ts' },
];

export interface CodeFile {
  readonly path: string;
  readonly text: string;
}

const NAME = /COMPLOT_(?:TEST_[A-Z0-9_]*[A-Z0-9]|DEV_[A-Z0-9_]*[A-Z0-9]|DEMO_DRIVER)\b/g;
/** Main's own code: it loads Electron (the host and the speech process never do). */
const MAIN_SIDE = /\bfrom\s*["']electron["']|\brequire\(\s*["']electron["']\s*\)/;
/** Main drops every `COMPLOT_TEST_*` variable on the way to a process it starts... */
const PREFIX_FILTER = /\.startsWith\(\s*["']COMPLOT_TEST_["']\s*\)/;
/** ...when packaged: once for the host, once for the speech process. */
const FILTER_SWITCH = /allowTestHooks\s*:\s*!\s*[\w$.]*isPackaged\b/g;
/** How far from a read of a switch in main its packaged test may stand. */
const GATE_REACH = 240;
/**
 * Just before a name, what makes it a read: `env.NAME`, `env?.NAME`, `env["NAME"]`. A mention
 * that reads nothing (the doc comment the release build keeps, a name in a list) switches
 * nothing on, in main or anywhere.
 */
const READ_BEFORE = /\benv\s*(?:\?\.|\.)\s*$|\benv\s*(?:\?\.)?\[\s*["'`]$/;

export interface SwitchReport {
  /** What would let a switch work in the installable app. Empty: none. */
  readonly problems: readonly string[];
  /** Every switch name found, with how it stays out of the installable app. */
  readonly found: readonly string[];
}

/** The development switches in the code of the archive, and whether each is out or inert. */
export function checkDevSwitches(
  files: readonly CodeFile[],
  table: readonly DevSwitch[] = DEV_SWITCHES,
): SwitchReport {
  const problems: string[] = [];
  const found = new Set<string>();
  const known = new Map(table.map((entry) => [entry.name, entry]));
  const mainFiles = files.filter((file) => MAIN_SIDE.test(file.text));
  const filtered =
    mainFiles.some((file) => PREFIX_FILTER.test(file.text)) &&
    mainFiles.reduce((count, file) => count + (file.text.match(FILTER_SWITCH)?.length ?? 0), 0) >=
      2;
  for (const file of files) {
    const mainSide = MAIN_SIDE.test(file.text);
    for (const match of file.text.matchAll(NAME)) {
      const name = match[0];
      found.add(name);
      const entry = known.get(name);
      const at = `${name} in ${file.path}`;
      if (entry === undefined) {
        problems.push(`${at}: not a listed switch (scripts/package/dev-switches.ts)`);
        continue;
      }
      if (entry.packaged === 'absent') {
        problems.push(`${at}: should be compiled out of the release build (${entry.where})`);
        continue;
      }
      const index = match.index ?? 0;
      if (!READ_BEFORE.test(file.text.slice(Math.max(0, index - 16), index))) continue;
      if (mainSide) {
        const around = file.text.slice(Math.max(0, index - GATE_REACH), index + GATE_REACH);
        if (!/isPackaged|\bpackaged\b/.test(around)) {
          problems.push(`${at}: main reads it without a test of a packaged app beside it`);
        }
      } else if (!filtered) {
        problems.push(
          `${at}: main does not keep COMPLOT_TEST_* from the processes it starts when packaged`,
        );
      }
    }
  }
  return {
    problems: [...new Set(problems)],
    found: [...found].sort().map((name) => `${name}: ${known.get(name)?.packaged ?? 'unlisted'}`),
  };
}
