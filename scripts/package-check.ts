/**
 * Checks the installable app built by `pnpm package`, without ever running
 * the installer or the uninstaller:
 *
 *   1. names: what the installer and the app will use on a person's computer
 *      (read from the build's outputs) never collides with the earlier
 *      program also called Complot;
 *   2. contents: sizes, the largest items, what must not ship, the notices,
 *      the fuses and the archive's integrity record;
 *   3. run: the unpacked app (dist/win-unpacked) started by this script with
 *      a temporary data folder and no coding tool: the window, the host, both
 *      sections, a real PowerShell in the side panel, the files tree and the
 *      viewer, a browser tab on a page served here, the speech engine, close
 *      to the tray, a second start, the tray's menu, start time and memory;
 *   4. update (`--update`): a copy of the unpacked app follows a whole update
 *      from a stand-in of the releases it was built to look at: nothing while
 *      they are private, a wrong checksum refused, then the newer version
 *      downloaded, put in its place by a stand-in of the installer and opened
 *      on the same data. It packs the build once more, as that newer version.
 *
 *   node scripts/package-check.ts [--no-run] [--update] [--keep] [--identity <file>] [--app <folder>]
 *
 * `--app` checks an installed copy instead of dist/win-unpacked: the folder the
 * installer wrote, after someone ran the installer by hand or on purpose.
 *
 * Every process it stops is one it started (or a child of one), looked up by
 * process id, never by name. Nothing is downloaded: the speech check uses a
 * model already on this computer (COMPLOT_CHECK_MODELS, a `speech-models`
 * folder) and otherwise stops at "the engine asks for a model".
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from '@playwright/test';
import { NOTICES_FILE, parseNotices } from '../src/shared/notices.ts';
import { TOOL_UPDATE_HOSTS } from '../src/shared/toolUpdateHosts.ts';
import { noticesList } from './build/notices-text.ts';
import {
  type StandInReleases,
  standInSwitches,
  startStandInReleases,
} from './lib/standin-releases.ts';
import {
  executableHoldsHash,
  headerHash,
  listArchive,
  readFromArchive,
  readFuses,
} from './package/asar.ts';
import { checkDevSwitches } from './package/dev-switches.ts';
import {
  parseIdentity,
  RESERVED,
  reservedAppId,
  reservedExecutable,
  reservedFolder,
  reservedShortcut,
  reservedUninstallKey,
} from './package/identity.ts';
import { NEWER, packNewer, standInInstaller } from './package/update-run.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(name);
const option = (name: string): string | undefined => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};

/** The app's folder: the build's own, or with `--app` a copy the installer put on this computer. */
const UNPACKED = resolve(option('--app') ?? join(DIST, 'win-unpacked'));
const ARCHIVE = join(UNPACKED, 'resources', 'app.asar');
const WIN = join(ROOT, 'scripts', 'package', 'win.ps1');
/** Where the run's pictures go (`COMPLOT_CHECK_SHOTS`, or the project's `.tmp`). */
const SHOTS = process.env.COMPLOT_CHECK_SHOTS ?? join(ROOT, '.tmp', 'package-shots');

// ------------------------------------------------------------------ report

type Status = 'pass' | 'fail' | 'info' | 'skip';
const results: { section: string; status: Status; name: string }[] = [];

function note(section: string, status: Status, name: string, detail = ''): void {
  results.push({ section, status, name });
  const line = `${status.toUpperCase().padEnd(4)}  [${section}] ${name}`;
  console.log(detail === '' ? line : `${line} - ${detail}`);
}

function check(section: string, name: string, ok: boolean, detail = ''): boolean {
  note(section, ok ? 'pass' : 'fail', name, detail);
  return ok;
}

const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function folderSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? folderSize(path) : statSync(path).size;
  }
  return total;
}

function filesUnder(dir: string, prefix = ''): { path: string; size: number }[] {
  const files: { path: string; size: number }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const name = `${prefix}${entry.name}`;
    if (entry.isDirectory()) files.push(...filesUnder(path, `${name}/`));
    else files.push({ path: name, size: statSync(path).size });
  }
  return files;
}

function executableName(): string | null {
  const identity = join(DIST, 'installer-identity.txt');
  if (existsSync(identity)) {
    const name = parseIdentity(readFileSync(identity, 'utf8')).get('executable')?.[0];
    if (name !== undefined) return name;
  }
  const exes = existsSync(UNPACKED)
    ? readdirSync(UNPACKED).filter((file) => /\.exe$/i.test(file))
    : [];
  return exes.length === 1 ? (exes[0] ?? null) : null;
}

// --------------------------------------------------------------- 1. names

function checkNames(identityFile: string): void {
  const S = 'names';
  if (!check(S, 'the installer wrote down its names while compiling', existsSync(identityFile))) {
    return;
  }
  const identity = parseIdentity(readFileSync(identityFile, 'utf8'));
  const one = (key: string): string => identity.get(key)?.[0] ?? '';
  const all = (key: string): string[] => identity.get(key) ?? [];

  const exe = one('executable');
  check(S, 'executable', exe !== '' && reservedExecutable(exe) === null, exe);
  check(S, 'install folder', reservedFolder(one('installFolder')) === null, one('installFolder'));
  const menu = one('startMenuShortcut');
  check(S, 'Start menu shortcut', menu !== '' && reservedShortcut(menu) === null, menu);
  const desktop = one('desktopShortcut');
  check(
    S,
    'desktop shortcut',
    desktop === 'none' || (desktop !== '' && reservedShortcut(desktop) === null),
    desktop,
  );
  // The uninstaller removes these when the registry does not name its shortcuts.
  const fallback = one('fallbackShortcutName');
  const fallbacks = [`$SMPROGRAMS\\${fallback}.lnk`, `$DESKTOP\\${fallback}.lnk`];
  check(
    S,
    'shortcuts the uninstaller falls back to',
    fallback !== '' && fallbacks.every((path) => reservedShortcut(path) === null),
    fallbacks.join(', '),
  );
  const uninstallKey = one('uninstallRegistryKey');
  check(
    S,
    'uninstall entry',
    uninstallKey !== '' && reservedUninstallKey(uninstallKey) === null,
    `${uninstallKey} (shown as "${one('uninstallDisplayName')}")`,
  );
  const installKey = one('installRegistryKey');
  check(S, 'install registry key', reservedUninstallKey(installKey) === null, installKey);
  note(S, 'info', 'installer instance lock', one('installerMutex'));
  const copy = one('installerCopy');
  check(S, 'copy of the installer kept for updates', reservedFolder(copy) === null, copy);
  const wiped = all('deleteAppData');
  const hits = wiped.filter((path) => reservedFolder(path) !== null);
  check(
    S,
    'folders removed by "--delete-app-data"',
    wiped.length > 0 && hits.length === 0,
    hits.length > 0 ? `touches ${hits.join(', ')}` : wiped.join(', '),
  );
  note(S, 'info', 'app data removed on uninstall', one('deleteAppDataOnUninstall'));
  const appId = one('appId');
  check(S, 'app id (taskbar, notifications)', reservedAppId(appId) === null, appId);
}

/**
 * The update feed this build was given, as electron-vite reads it in `--mode package`: the
 * environment, then `.env.package.local`, `.env.package`, `.env.local`, `.env`.
 */
function buildFeed(): string | null {
  const from = (text: string): string | undefined =>
    /^\s*MAIN_VITE_UPDATE_FEED\s*=\s*['"]?([^'"\r\n]*)/m.exec(text)?.[1]?.trim();
  const usable = (value: string): string | null => (value === 'none' ? null : value);
  if (process.env.MAIN_VITE_UPDATE_FEED) return usable(process.env.MAIN_VITE_UPDATE_FEED);
  for (const name of ['.env.package.local', '.env.package', '.env.local', '.env']) {
    const file = join(ROOT, name);
    const value = existsSync(file) ? from(readFileSync(file, 'utf8')) : undefined;
    if (value) return usable(value);
  }
  return null;
}

/** `owner/repository` when the feed is a repository of the code host, else `null`. */
function feedRepository(): string | null {
  return /^https:\/\/github\.com\/([^/]+\/[^/]+)/.exec(buildFeed() ?? '')?.[1] ?? null;
}

/** The releases this build looks at, stood in for on this computer. */
async function standInFeed(): Promise<StandInReleases | null> {
  const slug = feedRepository();
  return slug === null ? null : await startStandInReleases({ slug, tls: true });
}

function mainCode(): string {
  return listArchive(ARCHIVE)
    .filter((entry) => !entry.unpacked && /^out\/(main|preload)\/.*\.(c?js)$/.test(entry.path))
    .map((entry) => readFromArchive(ARCHIVE, entry.path).toString('utf8'))
    .join('\n');
}

function checkAppNames(): void {
  const S = 'names';
  if (!check(S, 'unpacked app exists', existsSync(ARCHIVE), UNPACKED)) return;
  const exes = readdirSync(UNPACKED).filter((file) => /\.exe$/i.test(file));
  const reserved = exes.filter((file) => reservedExecutable(file) !== null);
  check(S, 'executables in the app folder', reserved.length === 0, exes.join(', '));

  const code = mainCode();
  const appIdSet = /setAppUserModelId\(\s*APP_ID\s*\)/.test(code);
  const appId = /APP_ID\s*=\s*["']([^"']+)["']/.exec(code)?.[1] ?? '';
  check(
    S,
    'app id the running app sets',
    appIdSet && appId !== '' && reservedAppId(appId) === null,
    appId,
  );
  const named = RESERVED.appIds.filter(
    (id) => code.includes(`'${id}'`) || code.includes(`"${id}"`),
  );
  check(S, 'no other program’s app id in the shipped code', named.length === 0, named.join(', '));
  // The folder of the installed app: the name returned right under the packaged test in
  // `data-dir.ts` (`if (isPackaged) return { kind: 'default', name: … }`).
  const dataName =
    /if\s*\(\s*isPackaged\s*\)\s*return\s*\{[^}]*?name:\s*["']([^"']+)["']/.exec(code)?.[1] ?? '';
  const data = `%APPDATA%\\${dataName}`;
  const models = `%LOCALAPPDATA%\\${dataName}\\speech-models`;
  check(
    S,
    'data folder',
    dataName !== '' && reservedFolder(data) === null && reservedFolder(models) === null,
    `${data}; speech models in ${models}; updates in ${data}\\updates`,
  );
  check(
    S,
    'registers no protocol',
    !code.includes('setAsDefaultProtocolClient'),
    'no setAsDefaultProtocolClient in the shipped code',
  );
  const config = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8');
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    build?: unknown;
  };
  check(
    S,
    'registers no file type or protocol at install',
    !/^\s*(fileAssociations|protocols):/m.test(config) && manifest.build === undefined,
    'electron-builder.yml has neither key; package.json has no build config',
  );
  check(
    S,
    'single-instance lock',
    code.includes('requestSingleInstanceLock') && /setPath\(\s*["']userData["']/.test(code),
    'held per data folder (userData is set first); proved by a second start below',
  );
  note(S, 'info', 'tray icon', 'no GUID: Windows keys its settings by the executable path');
  const version = powershell(
    `(Get-Item -LiteralPath '${join(UNPACKED, exes[0] ?? '')}').VersionInfo | Select-Object ProductName,FileDescription,OriginalFilename | ConvertTo-Json -Compress`,
  ).trim();
  note(S, 'info', 'executable version record', version);
}

// ------------------------------------------------------------ 2. contents

/** Text only the demo tool's scripted turns carry, and only a page for development. */
const DEMO_MARKER = 'The demo tool failed on purpose.';
const DEV_MARKER = 'File request';

function checkContents(): void {
  const S = 'contents';
  const installers = readdirSync(DIST).filter((file) => /-Setup-.*\.exe$/i.test(file));
  for (const file of installers) {
    note(S, 'info', 'installer', `${file}: ${mb(statSync(join(DIST, file)).size)}`);
  }
  check(S, 'one installer', installers.length === 1, installers.join(', '));
  note(S, 'info', 'unpacked app', mb(folderSize(UNPACKED)));

  const files = filesUnder(UNPACKED).filter(
    (file) => !file.path.startsWith('resources/app.asar.unpacked/'),
  );
  const archive = listArchive(ARCHIVE);
  const items = [
    ...files,
    ...archive
      .filter((entry) => entry.unpacked)
      .map((entry) => ({
        path: `resources/app.asar.unpacked/${entry.path}`,
        size: entry.size,
      })),
  ].sort((a, b) => b.size - a.size);
  console.log('      the ten largest files:');
  for (const item of items.slice(0, 10))
    console.log(`        ${mb(item.size).padStart(9)}  ${item.path}`);
  console.log('      the ten largest inside the archive:');
  for (const entry of archive
    .filter((e) => !e.unpacked)
    .sort((a, b) => b.size - a.size)
    .slice(0, 10)) {
    console.log(`        ${mb(entry.size).padStart(9)}  ${entry.path}`);
  }

  const maps = archive.filter((entry) => entry.path.endsWith('.map'));
  check(S, 'no source maps', maps.length === 0, maps.slice(0, 3).join(', '));
  const tests = archive.filter((entry) =>
    /(\.(test|spec)\.[cm]?[jt]sx?$)|((^|\/)(tests?|__tests__|fixtures?)\/)/.test(entry.path),
  );
  check(
    S,
    'no tests or fixtures',
    tests.length === 0,
    tests
      .slice(0, 3)
      .map((e) => e.path)
      .join(', '),
  );
  const pdbs = files.filter((file) => file.path.endsWith('.pdb'));
  const unpackedPdbs = archive.filter((entry) => entry.path.endsWith('.pdb'));
  check(S, 'no debug symbols', pdbs.length + unpackedPdbs.length === 0);
  const prebuilds = [
    ...new Set(
      archive
        .map((entry) => /node_modules\/node-pty\/prebuilds\/([^/]+)\//.exec(entry.path)?.[1])
        .filter((name): name is string => name !== undefined),
    ),
  ];
  check(
    S,
    'terminal prebuilds: Windows x64 only',
    prebuilds.join() === 'win32-x64',
    prebuilds.join(', '),
  );
  const winpty = archive.filter((entry) => /winpty|\/pty\.node$/.test(entry.path));
  check(S, 'no winpty (ConPTY only)', winpty.length === 0);
  const locales = readdirSync(join(UNPACKED, 'locales')).sort();
  check(
    S,
    'Chromium texts: English and Spanish only',
    locales.join() === 'en-US.pak,es-419.pak,es.pak',
    locales.join(', '),
  );
  const unusedIcons = archive.filter((entry) =>
    /^resources\/(icons\/|icon\.(png|svg)$)/.test(entry.path),
  );
  check(S, 'no icons the app never loads', unusedIcons.length === 0);
  const codeFiles = archive
    .filter((entry) => !entry.unpacked && /\.(c?js|html)$/.test(entry.path))
    .map((entry) => ({
      path: entry.path,
      text: readFromArchive(ARCHIVE, entry.path).toString('utf8'),
    }));
  const code = codeFiles.map((file) => file.text).join('\n');
  check(S, 'no demo tool', !code.includes(DEMO_MARKER));
  check(S, 'no development pages', !code.includes(DEV_MARKER));
  // Every development switch is compiled out, or kept from working (dev-switches.ts).
  const switches = checkDevSwitches(codeFiles);
  note(S, 'info', 'development switches in the archive', switches.found.join(', ') || 'none');
  check(
    S,
    'no development switch works in the installable app',
    switches.problems.length === 0,
    switches.problems.slice(0, 3).join('; '),
  );
  check(
    S,
    'no update config written by the builder',
    !existsSync(join(UNPACKED, 'resources', 'app-update.yml')),
  );
  // The feed file is ours (scripts/feed-file.ts): it names this installer, its size and checksum.
  const feedFile = join(DIST, 'latest.yml');
  const feedText = existsSync(feedFile) ? readFileSync(feedFile, 'utf8') : '';
  const installer = installers.length === 1 ? join(DIST, installers[0] ?? '') : null;
  const installerSha =
    installer === null ? '' : createHash('sha512').update(readFileSync(installer)).digest('base64');
  check(
    S,
    'latest.yml names this installer and its checksum',
    installer !== null &&
      feedText.includes(`path: ${installers[0]}`) &&
      feedText.includes(`sha512: ${installerSha}`) &&
      feedText.includes(`size: ${statSync(installer).size}`),
  );
  const sumFile = installer === null ? '' : `${installer}.sha256`;
  check(
    S,
    'the installer’s SHA-256 stands beside it',
    installer !== null &&
      existsSync(sumFile) &&
      readFileSync(sumFile, 'utf8') ===
        `${createHash('sha256').update(readFileSync(installer)).digest('hex')}  ${installers[0]}\n`,
  );
  check(S, 'no elevation helper', !existsSync(join(UNPACKED, 'resources', 'elevate.exe')));

  // Notices.
  let notices: ReturnType<typeof parseNotices> = null;
  try {
    notices = parseNotices(
      JSON.parse(readFromArchive(ARCHIVE, `out/renderer/${NOTICES_FILE}`).toString('utf8')),
    );
  } catch {
    notices = null;
  }
  if (
    check(S, 'notices file in the archive', notices !== null, `out/renderer/${NOTICES_FILE}`) &&
    notices
  ) {
    const names = new Set(notices.packages.map((entry) => entry.name));
    const shipped = [
      ...new Set(
        archive
          .map((entry) => /^(?:out\/)?node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(entry.path)?.[1])
          .filter((name): name is string => name !== undefined),
      ),
    ];
    const missing = shipped.filter((name) => !names.has(name));
    check(
      S,
      'every package shipped as files has its notice',
      missing.length === 0,
      missing.length > 0 ? `missing ${missing.join(', ')}` : shipped.join(', '),
    );
    const without = notices.packages.filter((entry) => entry.texts.length === 0);
    note(
      S,
      'info',
      `${notices.packages.length} packages listed, ${notices.packages.length - without.length} with their license text`,
      without.length > 0
        ? `no license file: ${without.map((entry) => `${entry.name} (${entry.license || 'none declared'})`).join(', ')}`
        : '',
    );
    const review = notices.packages.filter(
      (entry) => entry.license === '' || /SEE LICENSE|UNLICENSED|proprietary/i.test(entry.license),
    );
    if (review.length > 0) {
      note(
        S,
        'info',
        'licenses to read before distributing',
        review
          .map((entry) => `${entry.name} ${entry.version} (${entry.license || 'none'})`)
          .join(', '),
      );
    }
    const bare = notices.packages.filter((entry) => entry.texts.length === 0);
    check(
      S,
      'every package carries the text of its license',
      bare.length === 0,
      bare.map((entry) => entry.name).join(', '),
    );
    const said = join(ROOT, 'THIRD-PARTY-NOTICES.txt');
    const listed = existsSync(said) ? noticesList(readFileSync(said, 'utf8')) : [];
    const ships = notices.packages.map((p) => `${p.name} ${p.version} (${p.license})`);
    const apart = [
      ...ships.filter((one) => !listed.includes(one)),
      ...listed.filter((one) => !ships.includes(one)),
    ];
    check(
      S,
      'THIRD-PARTY-NOTICES.txt says what ships',
      apart.length === 0,
      apart.length > 0
        ? `write it again with node scripts/third-party.ts: ${apart.slice(0, 4).join(', ')}`
        : `${ships.length} packages`,
    );
    const other = notices.other.map((entry) => entry.file);
    check(
      S,
      'notices of fonts, speech models and the C runtime',
      other.some((file) => file.startsWith('speech-models/')) &&
        other.some((file) => /OFL/.test(file)) &&
        other.includes('microsoft-c-runtime'),
      `${other.length} files`,
    );
  }
  check(
    S,
    'Electron and Chromium notices beside the app',
    existsSync(join(UNPACKED, 'LICENSE.electron.txt')) &&
      existsSync(join(UNPACKED, 'LICENSES.chromium.html')),
  );

  // Fuses and the archive's integrity record, read back from the executable.
  const exe = executableName();
  if (exe === null || !existsSync(join(UNPACKED, exe))) {
    check(S, 'executable found', false);
    return;
  }
  const fuses = readFuses(join(UNPACKED, exe));
  const wanted: Record<string, 'on' | 'off'> = {
    runAsNode: 'off',
    enableCookieEncryption: 'on',
    enableNodeOptionsEnvironmentVariable: 'off',
    enableNodeCliInspectArguments: 'off',
    enableEmbeddedAsarIntegrityValidation: 'on',
    onlyLoadAppFromAsar: 'on',
    grantFileProtocolExtraPrivileges: 'off',
  };
  const wrong = Object.entries(wanted).filter(([name, value]) => fuses[name] !== value);
  check(
    S,
    'fuses read back from the executable',
    wrong.length === 0,
    Object.entries(fuses)
      .map(([name, value]) => `${name} ${value}`)
      .join(', '),
  );
  const hash = headerHash(ARCHIVE);
  check(
    S,
    'archive integrity: the executable holds the archive header’s hash',
    executableHoldsHash(join(UNPACKED, exe), hash),
    hash,
  );
}

// ----------------------------------------------------------- 3. the run

function powershell(command: string, timeout = 60_000): string {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', timeout, windowsHide: true },
  );
  if (result.status !== 0) throw new Error(`powershell: ${result.stderr || result.error}`);
  return result.stdout;
}

function win(...args: string[]): string {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WIN, ...args],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  if (result.status !== 0) throw new Error(`win.ps1 ${args[0]}: ${result.stderr || result.error}`);
  return result.stdout.trim();
}

interface WindowInfo {
  readonly hwnd: number;
  readonly class: string;
  readonly title: string;
  readonly visible: boolean;
}

function windowsOf(pid: number): WindowInfo[] {
  const text = win('windows', String(pid));
  return text === '' ? [] : (JSON.parse(text) as WindowInfo[]);
}

function mainWindow(pid: number): WindowInfo | undefined {
  return windowsOf(pid).find(
    (w) => w.class === 'Chrome_WidgetWin_1' && /(^|\W)Complot$/.test(w.title),
  );
}

interface Proc {
  readonly pid: number;
  readonly parent: number;
  readonly name: string;
  readonly path: string;
  readonly commandLine: string;
  readonly workingSet: number;
  readonly privateBytes: number;
  /** When it started, in milliseconds; 0 when the system does not say. */
  readonly created: number;
}

function allProcesses(): Proc[] {
  const listed = powershell(
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,WorkingSetSize,PrivatePageCount,@{n='Created';e={ if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 } }} | ConvertTo-Json -Compress",
  );
  // A command line of any program may hold control characters, which PowerShell writes as they are.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: those are what is taken out.
  const raw = JSON.parse(listed.replaceAll(/[\u0000-\u001f]/g, ' ')) as {
    ProcessId: number;
    ParentProcessId: number;
    Name: string | null;
    ExecutablePath: string | null;
    CommandLine: string | null;
    WorkingSetSize: number | null;
    PrivatePageCount: number | null;
    Created: number | null;
  }[];
  return raw.map((p) => ({
    pid: p.ProcessId,
    parent: p.ParentProcessId,
    name: p.Name ?? '',
    path: p.ExecutablePath ?? '',
    commandLine: p.CommandLine ?? '',
    workingSet: p.WorkingSetSize ?? 0,
    privateBytes: p.PrivatePageCount ?? 0,
    created: p.Created ?? 0,
  }));
}

/**
 * A process and everything below it (children outlive a parent that is gone). A child is younger
 * than its parent: an older process that names this number as its parent only names a dead one
 * whose number the system gave out again, and is not of this tree. Without that, an app that
 * happens to get the number of the long-gone parent of the system's own root processes counts
 * the whole machine as its own.
 */
function processTree(root: number, all: readonly Proc[] = allProcesses()): Proc[] {
  const tree: Proc[] = [];
  const seen = new Set<number>();
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    if (seen.has(pid)) continue;
    seen.add(pid);
    const found = all.find((p) => p.pid === pid);
    if (found !== undefined) tree.push(found);
    for (const child of all) {
      if (child.parent !== pid || child.pid === pid) continue;
      if (found !== undefined && child.created < found.created) continue;
      queue.push(child.pid);
    }
  }
  return tree;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Waits until the probe returns something truthy, and returns it. */
async function until<T>(
  what: string,
  probe: () => T | Promise<T>,
  timeout = 30_000,
): Promise<Exclude<T, undefined | null | false | '' | 0>> {
  const end = Date.now() + timeout;
  let last: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value as Exclude<T, undefined | null | false | '' | 0>;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`timed out: ${what}${last ? ` (${String(last)})` : ''}`);
    await sleep(250);
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

interface Started {
  readonly child: ChildProcess;
  readonly pid: number;
  readonly browser: Browser;
  readonly page: Page;
  readonly startMs: number;
}

/** Every process this run started, to stop by id if anything is left. */
const started = new Set<number>();
/** The page of the app started last, for a picture when a step fails. */
let shown: Page | undefined;

/** Waits until these processes have ended (up to 20 s); returns those still running. */
async function gone(tree: readonly Proc[]): Promise<Proc[]> {
  const end = Date.now() + 20_000;
  for (;;) {
    const living = new Set(allProcesses().map((p) => p.pid));
    const left = tree.filter((p) => living.has(p.pid));
    if (left.length === 0 || Date.now() > end) return left;
    await sleep(500);
  }
}

function environment(dataDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('COMPLOT_') || key.startsWith('ELECTRON_')) continue;
    env[key] = value;
  }
  env.COMPLOT_DATA_DIR = dataDir;
  // No coding tool is loaded, probed or started.
  env.COMPLOT_PROVIDERS = 'none';
  // A run kept behind the person's own windows (a build prepared for it).
  for (const name of ['COMPLOT_LOW', 'COMPLOT_NO_MOUSE']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return env;
}

/** The stand-in of the releases while a run of the app needs one. */
let releases: StandInReleases | null = null;

async function start(
  exe: string,
  dataDir: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<Started> {
  const port = await freePort();
  const began = performance.now();
  // The build asks for the address it was given; Chromium's own switches answer it here.
  const switches = releases === null ? [] : standInSwitches(releases.port);
  const child = spawn(exe, [`--remote-debugging-port=${port}`, ...switches], {
    env: { ...environment(dataDir), ...extra },
    stdio: 'ignore',
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error('the app did not start');
  started.add(pid);
  console.log(`      started ${exe} as process ${pid}`);
  const { browser, page } = await attach(port, dataDir);
  return { child, pid, browser, page, startMs: Math.round(performance.now() - began) };
}

/** The app that answers on this debugging port, once its window shows and its host is there. */
async function attach(port: number, dataDir: string): Promise<{ browser: Browser; page: Page }> {
  await until(
    'the debugging endpoint',
    async () => (await fetch(`http://127.0.0.1:${port}/json/version`)).ok,
    60_000,
  );
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = await until(
    'the app page',
    async () => {
      for (const context of browser.contexts()) {
        for (const candidate of context.pages()) {
          if (await candidate.evaluate(() => 'host' in document.documentElement.dataset)) {
            return candidate;
          }
        }
      }
      return undefined;
    },
    60_000,
  );
  shown = page;
  try {
    await page.waitForSelector('html[data-host="connected"][data-window="visible"]', {
      timeout: 60_000,
    });
  } catch (error) {
    // Say what the page and the app's own logs show, so a slow start can be told from a broken one.
    const marks = await page
      .evaluate(
        () =>
          `host ${document.documentElement.dataset.host}, window ${document.documentElement.dataset.window}`,
      )
      .catch(() => 'the page did not answer');
    const logs = ['main.log', 'host.log']
      .map((name) => join(dataDir, 'logs', name))
      .filter((file) => existsSync(file))
      .map((file) => readFileSync(file, 'utf8').trim().split('\n').slice(-3).join('\n'));
    throw new Error(`${String(error).split('\n')[0]} (${marks})\n${logs.join('\n')}`);
  }
  return { browser, page };
}

function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Stops what is left of a run, by process id, after checking it belongs to it. */
function stopLeftovers(roots: Iterable<number>, folder = UNPACKED): string[] {
  const stopped: string[] = [];
  const all = allProcesses();
  const fromApp = (proc: Proc | undefined): boolean =>
    proc?.path.toLowerCase().startsWith(folder.toLowerCase()) === true;
  for (const root of roots) {
    const top = all.find((p) => p.pid === root);
    // A root id that now names another program: nothing below it is this run's.
    if (top !== undefined && !fromApp(top)) continue;
    for (const proc of processTree(root, all).reverse()) {
      // The app's own processes, and what they started (the shell, its console host).
      const parent = all.find((p) => p.pid === proc.parent);
      const ours = fromApp(proc) || fromApp(parent) || proc.parent === root;
      if (!ours) continue;
      try {
        process.kill(proc.pid);
        stopped.push(`${proc.name} ${proc.pid}`);
      } catch {
        // already gone
      }
    }
  }
  return stopped;
}

/** Writes a project into the app's database, the app closed: the person's own, to be found again. */
function seedProject(file: string, name: string, path: string): void {
  const db = new DatabaseSync(file);
  try {
    db.prepare(
      `INSERT INTO projects_projects (id, path, path_key, name, sort, pinned, created_at, last_opened_at, settings, git)
       VALUES (?, ?, ?, ?, 0, 0, ?, ?, '{}', NULL)`,
    ).run(crypto.randomUUID(), path, path.toLowerCase(), name, Date.now(), Date.now());
  } finally {
    db.close();
  }
}

/**
 * Writes a thread of the project into the app's database (the app closed), for a
 * tool id this build does not have: the side panel opens, and nothing can start.
 */
function seedThread(file: string): string {
  const db = new DatabaseSync(file);
  try {
    const project = db.prepare('SELECT id, path FROM projects_projects LIMIT 1').get() as
      | { id: string; path: string }
      | undefined;
    if (project === undefined) throw new Error('no project in the database');
    const id = crypto.randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO sessions_threads (id, scope_kind, scope_id, title, title_source, provider_id,
         controls, cwd, instructions, provider_session_id, fork_of, state, pending_request_id,
         unread, preview, context, created_at, updated_at, archived_at)
       VALUES (?, 'project', ?, 'Package check', 'person', 'demo', '{}', ?, NULL, NULL, NULL,
         'idle', NULL, 0, NULL, NULL, ?, ?, NULL)`,
    ).run(id, project.id, project.path, now, now);
    db.prepare(
      `INSERT INTO code_threads (thread_id, project_id, kind, folder, repository, branch, base_ref,
         wanted_base, state, step, failure, pending, pinned, changes, active_at, created_at)
       VALUES (?, ?, 'root', ?, 0, NULL, NULL, NULL, 'ready', NULL, NULL, NULL, 0, NULL, ?, ?)`,
    ).run(id, project.id, project.path, now, now);
    return id;
  } finally {
    db.close();
  }
}

function makeProject(dir: string): void {
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'README.md'), '# Package check\n');
  writeFileSync(join(dir, 'src', 'hello.ts'), "export const hello = 'from the package check';\n");
}

function serve(requests: string[]): Promise<{ server: Server; url: string }> {
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    if (request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><title>Package check page</title><h1 id="proof">Served to the packaged app</h1>',
      );
      return;
    }
    response.writeHead(404).end();
  });
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () =>
      done({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }),
    ),
  );
}

/** The message the app's tray window receives from the taskbar, and the mouse messages it carries. */
const WM_TRAY = 0x8000 + 1;
const WM_LBUTTONDOWN = 0x0201;
const WM_RBUTTONDOWN = 0x0204;
const WM_CLOSE = 0x0010;
const WM_ENDSESSION = 0x0016;

function trayWindow(pid: number): WindowInfo | undefined {
  return windowsOf(pid).find((w) => w.class === 'Electron_NotifyIconHostWindow');
}

/** Clicks the tray icon (posted to the app's own tray window); returns the icon's id once the window shows. */
async function trayClick(pid: number): Promise<number | null> {
  const tray = trayWindow(pid);
  if (tray === undefined) return null;
  for (let id = 1; id <= 6; id++) {
    win('post', String(tray.hwnd), String(WM_TRAY), String(id), String(WM_LBUTTONDOWN));
    await sleep(700);
    if (mainWindow(pid)?.visible === true) return id;
  }
  return null;
}

/** Opens the tray icon's menu with a right click and invokes one of its items. */
function trayMenu(pid: number, id: number, item: string): boolean {
  const tray = trayWindow(pid);
  if (tray === undefined) return false;
  win('post', String(tray.hwnd), String(WM_TRAY), String(id), String(WM_RBUTTONDOWN));
  return win('menu', String(pid), item) === 'invoked';
}

/** Hides the main window the way its close button does. */
async function closeWindow(pid: number): Promise<void> {
  const window = mainWindow(pid);
  if (window === undefined) throw new Error('main window not found');
  win('post', String(window.hwnd), String(WM_CLOSE), '0', '0');
  await until('hidden', () => mainWindow(pid)?.visible === false, 10_000);
}

/** Quits through the tray menu, or as Windows does at sign-out when the menu cannot open. */
async function quit(app: Started, id: number | null): Promise<'tray' | 'session end'> {
  if (id !== null && trayMenu(app.pid, id, 'Quit Complot')) {
    await until('the app quits', () => exited(app.child), 30_000);
    return 'tray';
  }
  const window =
    mainWindow(app.pid) ??
    windowsOf(app.pid).find((w) => w.class.startsWith('Chrome_WidgetWin') && w.title === 'Complot');
  if (window !== undefined) win('post', String(window.hwnd), String(WM_ENDSESSION), '1', '0');
  await until('the app quits', () => exited(app.child), 30_000);
  return 'session end';
}

const TOOL_NAMES = /claude|codex|grok|opencode|cursor|agy|antigravity|gemini/i;

/** TCP connections of these processes to anything but this computer, right now. */
function remoteConnections(tree: readonly Proc[]): string[] {
  if (tree.length === 0) return [];
  return powershell(
    `Get-NetTCPConnection -OwningProcess ${tree.map((p) => p.pid).join(',')} -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -notin @('127.0.0.1','::1','0.0.0.0','::') } | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort)" }; exit 0`,
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
}

/** Removes a run's folder once the processes that held it are gone. */
async function removeLater(folder: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(folder, { recursive: true, force: true });
      return;
    } catch {
      await sleep(500);
    }
  }
}

async function shot(page: Page, name: string): Promise<void> {
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  } catch {
    // Pictures are a courtesy, not a check.
  }
}

async function step(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (shown !== undefined) await shot(shown, `failed-${name.replace(/\W+/g, '-')}`);
    check(
      'run',
      name,
      false,
      String(error instanceof Error ? error.message : error).split('\n')[0],
    );
  }
}

async function checkRun(): Promise<void> {
  const S = 'run';
  const exeName = executableName();
  if (exeName === null) {
    check(S, 'executable found', false);
    return;
  }
  const exe = join(UNPACKED, exeName);
  const work = join(ROOT, '.tmp', `package-run-${Date.now()}`);
  const dataDir = join(work, 'data');
  const project = join(work, 'project');
  mkdirSync(dataDir, { recursive: true });
  makeProject(project);
  const requests: string[] = [];
  const { server, url } = await serve(requests);

  // A model already on this computer, copied into the run's data folder.
  const models = process.env.COMPLOT_CHECK_MODELS;
  const modelId = 'parakeet-ultra';
  const haveModel =
    models !== undefined && existsSync(join(models, modelId)) && existsSync(join(models, 'vad'));
  if (haveModel) {
    for (const folder of [modelId, 'vad']) {
      cpSync(join(models, folder), join(dataDir, 'speech-models', folder), { recursive: true });
    }
  }

  let first: Started | undefined;
  let second = undefined as Started | undefined;
  releases = await standInFeed();
  if (releases !== null) releases.isPrivate = true;
  try {
    try {
      first = await start(exe, dataDir);
    } catch (error) {
      check(S, 'window opens and the host connects', false, String(error));
      return;
    }
    const app = first;
    const page = app.page;
    check(S, 'window opens and the host connects', true, `${app.startMs} ms on first start`);

    await step('welcome: a project from the system’s folder dialog', async () => {
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('button', { name: 'Choose a folder' }).click();
      const answer = win('folder', String(app.pid), project);
      if (answer !== 'answered') throw new Error(`folder dialog: ${answer}`);
      await dialog.getByText('project', { exact: true }).first().waitFor({ timeout: 20_000 });
      await shot(page, 'packaged-welcome-project');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('button', { name: 'Start a thread' }).click();
      await dialog.waitFor({ state: 'detached', timeout: 20_000 });
      check(S, 'welcome: a project from the system’s folder dialog', true, project);
    });

    await step('both sections draw', async () => {
      await page.locator('#section-tab-agents').click();
      await page.waitForSelector('#section-agents:not([hidden])', {
        state: 'attached',
        timeout: 20_000,
      });
      await shot(page, 'packaged-agents');
      await page.locator('#section-tab-code').click();
      await page.waitForSelector('#section-code:not([hidden])', {
        state: 'attached',
        timeout: 20_000,
      });
      check(S, 'both sections draw', true);
    });

    // The presses above go through the page and never meet the window's own hit test: a control
    // that lies inside a drag region looks fine to them and is dead to a real mouse (it happened: the
    // section switch and the sidebar's toggle). The window reads the regions in tree order, a
    // later box winning, so the same sum is done here for every control of the title bar.
    // The window's own sum of drag regions over the title bar, read the same way in both states.
    const readTitleBar = () => {
      const region = (el: Element): string => {
        const style = getComputedStyle(el);
        return style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
      };
      const boxes: { drag: boolean; rect: DOMRect }[] = [];
      for (const el of document.querySelectorAll('*')) {
        const value = region(el);
        if (value !== 'drag' && value !== 'no-drag') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) boxes.push({ drag: value === 'drag', rect });
      }
      const drags = (x: number, y: number): boolean => {
        let on = false;
        for (const { drag, rect } of boxes) {
          if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) on = drag;
        }
        return on;
      };
      const bar = document.querySelector('.shell-titlebar');
      const dead: string[] = [];
      let controls = 0;
      for (const el of bar?.querySelectorAll('button, [role="tab"], a, input') ?? []) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        controls += 1;
        if (drags(rect.left + rect.width / 2, rect.top + rect.height / 2)) {
          dead.push((el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30));
        }
      }
      const strip = bar?.getBoundingClientRect();
      // An empty part of the strip: between the section switch and the title.
      const empty =
        strip === undefined
          ? false
          : drags(strip.left + strip.width * 0.3, strip.top + strip.height / 2);
      let anyDrag = false;
      if (strip !== undefined) {
        for (let x = strip.left + 1; x < strip.right; x += 8) {
          if (drags(x, strip.top + strip.height / 2)) anyDrag = true;
        }
      }
      return { controls, dead, empty, anyDrag };
    };

    await step('title bar: every control takes a real press', async () => {
      const report = await page.evaluate(readTitleBar);
      check(
        S,
        'title bar: no control lies inside a drag region',
        report.controls >= 3 && report.dead.length === 0,
        report.dead.length === 0
          ? `${report.controls} controls`
          : `dead to a real press: ${report.dead.join(', ')}`,
      );
      check(S, 'title bar: its empty part still drags the window', report.empty);
    });

    // Full screen, like a film player's: over the taskbar, no window buttons, nothing drags.
    await step('title bar: full screen', async () => {
      // F11, as the person presses it: the page asks main, main tells the page.
      await page.keyboard.press('F11');
      await page.waitForFunction(
        () => document.documentElement.hasAttribute('data-fullscreen'),
        undefined,
        {
          timeout: 10_000,
        },
      );
      const report = await page.evaluate(readTitleBar);
      check(
        S,
        'full screen: no control lies inside a drag region',
        report.controls >= 3 && report.dead.length === 0,
        report.dead.length === 0
          ? `${report.controls} controls`
          : `dead to a real press: ${report.dead.join(', ')}`,
      );
      check(S, 'full screen: no part of the strip drags the window', !report.anyDrag);
      await page.keyboard.press('F11');
      await page.waitForFunction(
        () => !document.documentElement.hasAttribute('data-fullscreen'),
        undefined,
        {
          timeout: 10_000,
        },
      );
    });

    await step('speech engine', async () => {
      await page.evaluate(() => {
        window.location.hash = '#/settings/voice';
      });
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await settings.waitFor({ timeout: 20_000 });
      if (!haveModel) {
        note(S, 'info', 'speech engine', 'no model on this computer: nothing to load');
        await page.keyboard.press('Escape');
        return;
      }
      // With the model here, the Voice page measures this computer's speed by itself.
      const engineFile = join(dataDir, 'voice', 'engine.json');
      const speedFile = join(dataDir, 'voice', 'speed.json');
      const engine = await until(
        'the engine loads the model',
        () => (existsSync(engineFile) ? readFileSync(engineFile, 'utf8') : ''),
        120_000,
      );
      const speed = await until(
        'the bundled clip is transcribed',
        () => (existsSync(speedFile) ? readFileSync(speedFile, 'utf8') : ''),
        180_000,
      );
      const pids = processTree(app.pid)
        .filter((p) => /\.exe$/i.test(p.name) && p.path.toLowerCase() === exe.toLowerCase())
        .map((p) => p.pid);
      const modules = powershell(
        `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { $_.Modules } | Where-Object { $_.FileName -like '*transcribe.dll' -or $_.FileName -like '*ggml-base.dll' } | ForEach-Object { $_.FileName }`,
      )
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
      const fromArchive =
        modules.length > 0 &&
        modules.every((file) => file.toLowerCase().includes('app.asar.unpacked'));
      const record = JSON.parse(speed) as Record<
        string,
        { secondsPer30?: number; backend?: string }
      >;
      check(
        S,
        'speech engine loads its native libraries and transcribes the bundled clip',
        fromArchive && typeof record[modelId]?.secondsPer30 === 'number',
        `${modules.map((file) => file.replace(/^.*\\/, '')).join(', ')} from app.asar.unpacked; ${JSON.stringify(JSON.parse(engine))}; ${record[modelId]?.secondsPer30} s per 30 s`,
      );
      await shot(page, 'packaged-voice');
      await page.keyboard.press('Escape');
    });

    await step(
      'About has no updates row while the feed is silent, and lists the notices',
      async () => {
        await page.evaluate(() => {
          window.location.hash = '#/settings/about';
        });
        await page.locator('[id="settings-row-about-version"]').waitFor({ timeout: 20_000 });
        const updates = page.locator('[id="settings-row-about-updates"]');
        const rows = await updates.count();
        const said =
          rows === 0 ? '' : ((await updates.textContent()) ?? '').replace(/\s+/g, ' ').trim();
        const notices = parseNotices(
          JSON.parse(readFromArchive(ARCHIVE, `out/renderer/${NOTICES_FILE}`).toString('utf8')),
        );
        const count = notices?.packages.length ?? -1;
        const listed = await page
          .getByText(`Built with ${count} open-source packages`)
          .waitFor({ timeout: 20_000 })
          .then(() => 1)
          .catch(() => 0);
        await shot(page, 'packaged-about');
        check(
          S,
          'About has no updates row while the feed is silent, and lists the notices',
          rows === 0 && listed > 0,
          `feed: ${buildFeed() ?? 'none'}; "${said}"; "Built with ${count} open-source packages"`,
        );
        await page.keyboard.press('Escape');
      },
    );

    await step('no coding tool, no update traffic', async () => {
      const tree = processTree(app.pid);
      const tools = tree.filter((p) => TOOL_NAMES.test(p.name) || TOOL_NAMES.test(p.path));
      check(
        S,
        'no coding tool started',
        tools.length === 0,
        [...new Set(tree.map((p) => p.name))].join(', '),
      );
      const remote = remoteConnections(tree);
      check(
        S,
        'no connection off this computer',
        remote.length === 0,
        remote.length > 0 ? remote.join(', ') : 'sampled after the first start’s steps',
      );
      check(
        S,
        'the updater stayed inert',
        !existsSync(join(dataDir, 'updates')) &&
          (releases === null || releases.asked.every((one) => one.path.endsWith('/latest.yml'))),
        releases === null
          ? 'no feed in this build, no updates folder'
          : releases.asked.length === 0
            ? 'the feed was not asked yet; no updates folder'
            : 'the feed was asked and said there is nothing; no updates folder',
      );
    });

    await step('the tool update check, switched off, reads nothing', async () => {
      // On by default; with an installed tool it reads one address per tool, on these hosts.
      note(S, 'info', 'tool update check reads, when on', TOOL_UPDATE_HOSTS.join(', '));
      await page.evaluate(() => {
        window.location.hash = '#/settings/accounts';
      });
      const toggle = page.locator('[id="settings-row-accounts-check-tools"]').getByRole('switch');
      await toggle.waitFor({ timeout: 20_000 });
      if ((await toggle.getAttribute('aria-checked')) === 'true') await toggle.click();
      const off = (await toggle.getAttribute('aria-checked')) === 'false';
      await page.keyboard.press('Escape');
      await new Promise((done) => setTimeout(done, 3000));
      const remote = remoteConnections(processTree(app.pid));
      check(
        S,
        'switched off: no connection off this computer',
        off && remote.length === 0,
        remote.length > 0
          ? remote.join(', ')
          : off
            ? 'sampled 3 s after'
            : 'the switch did not turn off',
      );
    });

    await step('close hides to the tray', async () => {
      await closeWindow(app.pid);
      const state = await page.evaluate(() => document.documentElement.dataset.window);
      check(
        S,
        'close hides to the tray',
        !exited(app.child),
        `window hidden, data-window="${state}", process alive`,
      );
    });

    await step('a second start shows the first window', async () => {
      const began = performance.now();
      const other = spawn(exe, [], { env: environment(dataDir), stdio: 'ignore' });
      if (other.pid !== undefined) started.add(other.pid);
      await until('the second start ends', () => exited(other), 30_000);
      await until('the first window shows', () => mainWindow(app.pid)?.visible === true, 10_000);
      check(
        S,
        'a second start shows the first window',
        other.exitCode === 0,
        `second process ended with ${other.exitCode} after ${Math.round(performance.now() - began)} ms`,
      );
    });

    let trayId = null as number | null;
    await step('the tray icon and its menu', async () => {
      await closeWindow(app.pid);
      trayId = await trayClick(app.pid);
      check(S, 'a click on the tray icon shows the window', trayId !== null);
      if (trayId === null) return;
      await closeWindow(app.pid);
      const opened = trayMenu(app.pid, trayId, 'Open');
      if (opened) {
        await until('shown from the menu', () => mainWindow(app.pid)?.visible === true, 10_000);
      }
      // Windows opens a tray menu only for the app in front; this run never takes the
      // foreground from the person's own windows, so a closed menu is said, not failed.
      note(
        S,
        opened ? 'pass' : 'skip',
        'the tray menu’s Open shows the window',
        opened ? '' : 'not verified: the menu did not open for an app in the background',
      );
    });

    await step('quit stops everything', async () => {
      const tree = processTree(app.pid);
      const how = await quit(app, trayId);
      const left = await gone(tree);
      check(
        S,
        'quit stops everything',
        left.length === 0,
        `quit through the ${how === 'tray' ? 'tray menu’s Quit' : 'session-end message (the menu could not open)'}; ${tree.length} processes before, ${left.length} after`,
      );
    });

    // The side panel lives in a thread, and a thread needs a coding tool, which this run
    // never loads: one is written into the closed app's database instead, for a tool this
    // build does not have, so nothing could start it.
    let threadId = null as string | null;
    await step('a thread for the side panel', async () => {
      if (!exited(app.child)) throw new Error('the first start is still running');
      threadId = seedThread(join(dataDir, 'complot.db'));
      note(
        S,
        'info',
        'a thread for the side panel',
        'written into the database while the app was closed',
      );
    });

    // Start time and memory at rest, on a start that finds its data ready.
    await step('start time and memory at rest', async () => {
      second = await start(exe, dataDir);
      await sleep(20_000);
      const tree = processTree(second.pid);
      const kind = (p: Proc): string =>
        /--utility-sub-type=[\w.]*?\.(\w+)(\s|$)/.exec(p.commandLine)?.[1] ??
        /--type=([\w-]+)/.exec(p.commandLine)?.[1] ??
        (p.pid === second?.pid ? 'main' : p.name.replace(/\.exe$/i, ''));
      const lines = tree.map((p) => `${kind(p)} ${mb(p.privateBytes)}`);
      const total = tree.reduce((sum, p) => sum + p.privateBytes, 0);
      const working = tree.reduce((sum, p) => sum + p.workingSet, 0);
      note(
        S,
        'info',
        'start time and memory at rest',
        `${second.startMs} ms to a connected window; after 20 s: ${mb(total)} private, ${mb(working)} working set in ${tree.length} processes (${lines.join('; ')})`,
      );
    });

    if (second !== undefined && threadId !== null) {
      const later: Started = second;
      const page = later.page;
      await step('the thread opens', async () => {
        await page.getByText('Package check').first().click();
        await page.getByRole('button', { name: 'Toggle side panel' }).waitFor({ timeout: 20_000 });
      });
      const body = page.locator('#dock-body');
      const front = page.locator('.dock-tab[aria-selected="true"]');

      await step('files tree and file viewer', async () => {
        await page.keyboard.press('Control+Shift+E');
        await until(
          'files in front',
          async () => (await front.getAttribute('data-kind')) === 'files',
        );
        const tree = body.getByRole('tree');
        await tree.getByRole('treeitem', { name: /^src/ }).first().click();
        await tree
          .getByRole('treeitem', { name: /^hello[.]ts/ })
          .first()
          .click();
        await until(
          'the file in front',
          async () => (await front.getAttribute('data-kind')) === 'file',
        );
        await body.getByText('from the package check').first().waitFor({ timeout: 20_000 });
        check(S, 'files tree and file viewer', true, 'src/hello.ts opened from the tree');
      });

      await step('a real PowerShell in the side panel', async () => {
        await page.keyboard.press('Control+J');
        await until(
          'terminal in front',
          async () => (await front.getAttribute('data-kind')) === 'terminal',
        );
        const startButton = body.getByRole('button', { name: 'Start terminal' });
        if (await startButton.isVisible()) await startButton.click();
        const screen = body.locator('.xterm').first();
        await screen.waitFor({ state: 'visible', timeout: 30_000 });
        await screen.click();
        const proof = join(work, 'pty-proof.txt');
        await sleep(1500);
        await page.keyboard.type(
          `Set-Content -LiteralPath '${proof}' -Value ("pty " + $PSVersionTable.PSEdition)`,
        );
        await page.keyboard.press('Enter');
        const text = await until(
          'the command’s file',
          () => (existsSync(proof) ? readFileSync(proof, 'utf8').trim() : ''),
          30_000,
        );
        const tree = processTree(later.pid);
        const console_ = tree.find((p) => /^openconsole\.exe$/i.test(p.name));
        const shell = tree.find((p) => /^(powershell|pwsh)\.exe$/i.test(p.name));
        const fromArchive = console_?.path
          .toLowerCase()
          .startsWith(
            join(
              UNPACKED,
              'resources',
              'app.asar.unpacked',
              'node_modules',
              'node-pty',
            ).toLowerCase(),
          );
        check(
          S,
          'a real PowerShell in the side panel',
          text.startsWith('pty ') && shell !== undefined && fromArchive === true,
          `wrote "${text}"; ${shell?.name ?? 'no shell'} under ${console_?.path ?? 'no console host'}`,
        );
        await shot(page, 'packaged-terminal');
      });

      await step('a browser tab loads a page served here', async () => {
        await page.keyboard.press('Control+Shift+B');
        await until(
          'browser in front',
          async () => (await front.getAttribute('data-kind')) === 'browser',
        );
        const address = body.getByRole('combobox', { name: 'Address' });
        await address.click();
        await address.fill(url);
        await address.press('Enter');
        await until('the page request', () => requests.includes('/'), 30_000);
        const title = await until(
          'the page in the tab',
          async () => {
            for (const context of later.browser.contexts()) {
              for (const candidate of context.pages()) {
                if (candidate.url() === url) return await candidate.title();
              }
            }
            return '';
          },
          30_000,
        );
        check(
          S,
          'a browser tab loads a page served here',
          title === 'Package check page',
          `${url} → "${title}"`,
        );
        await shot(page, 'packaged-browser');
      });

      await step('quit stops everything, the terminal too', async () => {
        const tree = processTree(later.pid);
        const tools = tree.filter((p) => TOOL_NAMES.test(p.name) || TOOL_NAMES.test(p.path));
        check(
          S,
          'no coding tool started',
          tools.length === 0,
          [...new Set(tree.map((p) => p.name))].join(', '),
        );
        const remote = remoteConnections(tree);
        check(
          S,
          'no connection off this computer with a terminal and a browser tab open',
          remote.length === 0,
          remote.join(', '),
        );
        const how = await quit(later, trayId);
        const left = await gone(tree);
        check(
          S,
          'quit stops everything, the terminal too',
          left.length === 0,
          `through the ${how === 'tray' ? 'tray menu' : 'session-end message'}; ${tree.length} processes before, ${left.length} after`,
        );
      });
    }
  } finally {
    await first?.browser.close().catch(() => undefined);
    await second?.browser.close().catch(() => undefined);
    await new Promise<void>((done) => server.close(() => done()));
    await releases?.stop();
    releases = null;
    await sleep(1000);
    const stopped = stopLeftovers(started);
    if (stopped.length > 0) note(S, 'info', 'stopped what was left', stopped.join(', '));
    if (!flag('--keep')) {
      await removeLater(work);
    } else note(S, 'info', 'run folder kept', work);
  }
}

// ------------------------------------------------------- 4. a whole update

/** Settings › About's updates row, once it is there. */
async function updatesRow(page: Page, timeout: number): Promise<string> {
  await page.evaluate(() => {
    window.location.hash = '#/settings/about';
  });
  const row = page.locator('[id="settings-row-about-updates"]');
  await row.waitFor({ timeout });
  return ((await row.textContent()) ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * A copy of the unpacked app, on a data folder of its own, through a whole update. Each start
 * looks at the feed half a minute after it opens; nothing presses "Check now".
 */
async function checkUpdate(): Promise<void> {
  const S = 'update';
  const exeName = executableName();
  releases = await standInFeed();
  if (exeName === null || releases === null) {
    note(S, 'skip', 'a whole update', 'this build has no feed on the code host');
    return;
  }
  const feed = releases;
  const work = join(ROOT, '.tmp', `package-update-${Date.now()}`);
  const dataDir = join(work, 'data');
  const installed = join(work, 'installed');
  const said = join(work, 'installer.log');
  const LOOK = 90_000;
  mkdirSync(dataDir, { recursive: true });
  let app: Started | undefined;
  const logged = (text: string): boolean => {
    const file = join(dataDir, 'logs', 'main.log');
    return existsSync(file) && readFileSync(file, 'utf8').includes(text);
  };
  const stop = async (): Promise<void> => {
    if (app === undefined) return;
    const tree = processTree(app.pid);
    await quit(app, null);
    await gone(tree);
    await app.browser.close().catch(() => undefined);
    app = undefined;
  };
  try {
    console.log('      packing the build once more as the newer version');
    const newer = packNewer(ROOT, join(work, 'newer'));
    cpSync(UNPACKED, installed, { recursive: true });
    const release = {
      version: NEWER,
      file: `ComplotDesktop-Setup-${NEWER}.exe`,
      installer: standInInstaller(join(work, 'stand-in')),
    };
    const exe = join(installed, exeName);
    const own = powershell(`(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`).trim();

    feed.release = release;
    feed.isPrivate = true;
    app = await start(exe, dataDir);
    const mark = await app.page.evaluate(() => document.documentElement.dataset.update ?? '');
    await until('the first look at the feed', () => feed.asked.length > 0, LOOK);
    await sleep(2000);
    check(
      S,
      'private releases: nothing on screen, one line in the log',
      mark === 'none' &&
        (await app.page.evaluate(() => document.documentElement.dataset.update)) === 'none' &&
        logged('no release at the update feed yet') &&
        !logged('update check failed'),
      feed.asked.map((one) => `${one.status} ${one.path}`).join(', '),
    );
    await stop();
    // Something of the person's, to be found again after the update.
    const project = join(work, 'project');
    makeProject(project);
    seedProject(join(dataDir, 'complot.db'), 'Kept project', project);

    feed.isPrivate = false;
    feed.release = { ...release, wrongSum: true };
    app = await start(exe, dataDir);
    const refused = await updatesRow(app.page, LOOK).then(async (text) => {
      const shownNow = app;
      if (shownNow === undefined) return text;
      await shownNow.page.waitForSelector('html[data-update="error"]', { timeout: LOOK });
      return updatesRow(shownNow.page, 5000);
    });
    check(
      S,
      'a wrong checksum: refused, said in Settings only, the file gone',
      readdirSync(join(dataDir, 'updates')).length === 0 &&
        (await app.page.locator('.upd-title').count()) === 0,
      `"${refused}"`,
    );
    await shot(app.page, 'update-refused');
    await stop();

    feed.release = release;
    feed.asked.length = 0;
    const port = await freePort();
    app = await start(exe, dataDir, {
      STANDIN_FROM: newer,
      STANDIN_TO: installed,
      STANDIN_EXE: exeName,
      STANDIN_LOG: said,
      STANDIN_ARGS: [`--remote-debugging-port=${port}`, ...standInSwitches(feed.port)]
        .map((one) => `"${one}"`)
        .join(' '),
    });
    const before = app;
    await before.page.waitForSelector('html[data-update="ready"]', { timeout: LOOK });
    const press = before.page.getByRole('button', { name: 'Update', exact: true });
    // The welcome of a new data folder covers the title bar.
    await before.page.keyboard.press('Escape');
    await press.waitFor({ timeout: 10_000 });
    check(
      S,
      'the newer version is offered in the title bar',
      true,
      feed.asked.map((one) => one.status).join(', '),
    );
    await shot(before.page, 'update-offered');
    const tree = processTree(before.pid);
    await press.click();
    await until('the app leaves', () => exited(before.child), 60_000);
    const left = await gone(tree);
    await until(
      'the new version is started',
      () => {
        const found = /^started (\d+)$/m.exec(existsSync(said) ? readFileSync(said, 'utf8') : '');
        if (found?.[1] !== undefined) started.add(Number(found[1]));
        return found !== null;
      },
      90_000,
    );
    const opened = await attach(port, dataDir);
    const words = readFileSync(said, 'utf8').trim().split('\n');
    check(
      S,
      'one press: the app leaves, the installer runs as the updater starts it',
      left.length === 0 && words[0] === 'args --updated /S --force-run' && words[1] === 'free',
      words.join('; '),
    );
    const now = powershell(`(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`).trim();
    const log = readFileSync(join(dataDir, 'logs', 'main.log'), 'utf8');
    check(
      S,
      'the newer version opens by itself, on the same data',
      now.startsWith(NEWER) &&
        !own.startsWith(NEWER) &&
        log.includes(`"version":"${NEWER}"`) &&
        (await opened.page.getByText('Kept project').count()) > 0,
      `${own} → ${now}`,
    );
    await until(
      'the installer is removed',
      () => readdirSync(join(dataDir, 'updates')).length === 0,
      LOOK,
    );
    const done = await updatesRow(opened.page, 10_000);
    check(
      S,
      'once updated, it is up to date and the installer is removed',
      done.includes('Up to date'),
      `"${done}"`,
    );
    await shot(opened.page, 'update-done');
    await opened.browser.close().catch(() => undefined);
    app = undefined;
  } catch (error) {
    if (shown !== undefined) await shot(shown, 'failed-update');
    check(S, 'a whole update', false, String(error instanceof Error ? error.message : error));
  } finally {
    await app?.browser.close().catch(() => undefined);
    const stopped = stopLeftovers(started, installed);
    if (stopped.length > 0) note(S, 'info', 'stopped what was left', stopped.join(', '));
    await feed.stop();
    releases = null;
    if (!flag('--keep')) await removeLater(work);
    else note(S, 'info', 'run folder kept', work);
  }
}

// ------------------------------------------------------------------ main

async function main(): Promise<void> {
  const identity = option('--identity') ?? join(DIST, 'installer-identity.txt');
  checkNames(identity);
  if (option('--identity') !== undefined) {
    // Only the given names were asked for.
  } else {
    checkAppNames();
    checkContents();
    if (!flag('--no-run')) await checkRun();
    if (flag('--update')) await checkUpdate();
  }
  const failed = results.filter((result) => result.status === 'fail');
  console.log(
    `\n${results.filter((r) => r.status === 'pass').length} passed, ${failed.length} failed`,
  );
  process.exitCode = failed.length > 0 ? 1 : 0;
}

await main();
