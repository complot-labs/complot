import { describe, expect, it } from 'vitest';
import { checkDevSwitches, DEV_SWITCHES } from './dev-switches';

/** Main as the release build writes it: Electron loaded, the filter, its packaged switch. */
const MAIN = {
  path: 'out/main/index.js',
  text: [
    'import { app, utilityProcess } from "electron";',
    'for (const [key, value] of Object.entries(process.env)) {',
    '  if (key.startsWith("COMPLOT_TEST_") && !this.options.allowTestHooks) continue;',
    '}',
    'const host = new HostSupervisor({ allowTestHooks: !app.isPackaged });',
    'const voice = new VoiceSupervisor({ allowTestHooks: !app.isPackaged });',
    'const record = !app.isPackaged && process.env.COMPLOT_TEST_NOTIFY === "record";',
  ].join('\n'),
};
const HOST = {
  path: 'out/main/host.js',
  text: 'const raw = process.env.COMPLOT_TEST_SETTINGS; const busy = process.env.COMPLOT_TEST_BUSY;',
};

describe('the development switches in the installable app', () => {
  it('passes a build whose switches are all compiled out or inert', () => {
    const report = checkDevSwitches([MAIN, HOST]);
    expect(report.problems).toEqual([]);
    expect(report.found).toEqual([
      'COMPLOT_TEST_BUSY: inert',
      'COMPLOT_TEST_NOTIFY: inert',
      'COMPLOT_TEST_SETTINGS: inert',
    ]);
  });

  it('fails when a switch that must be compiled out is in the archive', () => {
    for (const name of [
      'COMPLOT_TEST_CODEX_REPLAY',
      'COMPLOT_TEST_CLAUDE_REPLAY',
      'COMPLOT_DEMO_DRIVER',
    ]) {
      const report = checkDevSwitches([
        MAIN,
        { path: 'out/main/drivers.js', text: `const recording = process.env.${name};` },
      ]);
      expect(report.problems).toEqual([
        expect.stringMatching(
          new RegExp(`^${name} in out/main/drivers.js: should be compiled out`),
        ),
      ]);
    }
  });

  it('fails on a switch nobody listed', () => {
    const report = checkDevSwitches([
      MAIN,
      { path: 'out/main/host.js', text: 'if (process.env.COMPLOT_TEST_NEW_THING) open();' },
    ]);
    expect(report.problems).toEqual([
      expect.stringMatching(/^COMPLOT_TEST_NEW_THING in out\/main\/host.js: not a listed switch/),
    ]);
  });

  it('fails when main hands test switches to the host of a packaged app', () => {
    const open = { ...MAIN, text: MAIN.text.replaceAll('!app.isPackaged', 'true') };
    const report = checkDevSwitches([open, HOST]);
    expect(report.problems).toContainEqual(
      expect.stringMatching(/^COMPLOT_TEST_SETTINGS in out\/main\/host.js: main does not keep/),
    );
    const unfiltered = {
      ...MAIN,
      text: MAIN.text.replace('key.startsWith("COMPLOT_TEST_")', 'false'),
    };
    expect(checkDevSwitches([unfiltered, HOST]).problems).toHaveLength(2);
  });

  it('fails when main reads a switch without a packaged test beside it', () => {
    const main = {
      ...MAIN,
      text: `${MAIN.text}\n${' '.repeat(400)}const feed = process.env.COMPLOT_TEST_UPDATE_FEED;`,
    };
    expect(checkDevSwitches([main]).problems).toEqual([
      expect.stringMatching(
        /^COMPLOT_TEST_UPDATE_FEED in out\/main\/index.js: main reads it without/,
      ),
    ]);
  });

  it('passes a switch main only names in a comment, as the release build keeps it', () => {
    const main = {
      ...MAIN,
      text: [
        MAIN.text,
        '/**',
        ' * Development builds may point at a local feed (`COMPLOT_TEST_UPDATE_FEED`) and,',
        ' * with `COMPLOT_TEST_UPDATE_DRY=1`, keep the installer instead of running it.',
        ' */',
        ' '.repeat(400),
        'const feed = (!options.packaged ? process.env.COMPLOT_TEST_UPDATE_FEED : void 0);',
        'const dry = !options.packaged && process.env.COMPLOT_TEST_UPDATE_DRY === "1";',
      ].join('\n'),
    };
    expect(checkDevSwitches([main]).problems).toEqual([]);
    // The same comment is not a pass for a read that has no packaged test beside it.
    const open = { ...main, text: main.text.replaceAll('options.packaged', 'false') };
    expect(checkDevSwitches([open]).problems).toHaveLength(2);
  });

  it('a development switch of main is held to the same rule as a test switch', () => {
    const beside = {
      ...MAIN,
      text: `${MAIN.text}\nif (isPackaged) return own;\nif (env.COMPLOT_DEV_DEFAULT_DATA === "1") return shared;`,
    };
    const report = checkDevSwitches([beside]);
    expect(report.problems).toEqual([]);
    expect(report.found).toContain('COMPLOT_DEV_DEFAULT_DATA: inert');
    const alone = {
      ...MAIN,
      text: `${MAIN.text}\n${' '.repeat(400)}if (env.COMPLOT_DEV_DEFAULT_DATA === "1") return shared;`,
    };
    expect(checkDevSwitches([alone]).problems).toEqual([
      expect.stringMatching(
        /^COMPLOT_DEV_DEFAULT_DATA in out\/main\/index.js: main reads it without/,
      ),
    ]);
    const unlisted = {
      path: 'out/main/host.js',
      text: 'if (process.env.COMPLOT_DEV_NEW_THING) open();',
    };
    expect(checkDevSwitches([MAIN, unlisted]).problems).toEqual([
      expect.stringMatching(/^COMPLOT_DEV_NEW_THING in out\/main\/host.js: not a listed switch/),
    ]);
  });

  it('lists every switch the source reads', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(import.meta.dirname, '..', '..', 'src');
    const names = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          for (const match of readFileSync(path, 'utf8').matchAll(
            /COMPLOT_(?:TEST_[A-Z0-9_]*[A-Z0-9]|DEV_[A-Z0-9_]*[A-Z0-9]|DEMO_DRIVER)\b/g,
          )) {
            names.add(match[0]);
          }
        }
      }
    };
    walk(root);
    const listed = new Set(DEV_SWITCHES.map((entry) => entry.name));
    expect([...names].filter((name) => !listed.has(name))).toEqual([]);
  });
});
