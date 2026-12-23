/**
 * Makes a release from the commit that is checked out, and publishes it on
 * the repository the app looks at for updates (`.env.package`):
 *
 *   pnpm release 0.2.22 --dry-run    everything but the last step
 *   pnpm release 0.2.22              the same, then asks, then publishes
 *   pnpm release 0.2.22 --packaged   publishes the package made and checked
 *                                    before from this same commit (a second
 *                                    try after the upload failed)
 *
 * It refuses work that is not committed, a version package.json does not
 * carry, and one CHANGELOG.md says nothing about. It then packages, checks the
 * package (with a whole update, stand-ins only), writes `latest.yml` and the
 * SHA-256, shows what would be published, and publishes only after the version
 * is typed. Publishing is GitHub's own command-line tool (`gh`), with the
 * account signed in there; nothing here holds a token.
 *
 * `COMPLOT_GH` names another program in the tool's place, or a script to run
 * with node: how this is tried without publishing anything.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  changelogEntry,
  feedOf,
  hindrances,
  installerName,
  publishArguments,
  type Remote,
  refusals,
  releaseNotes,
  repositoryOf,
  tagOf,
} from './release/plan.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'dry-run': { type: 'boolean', default: false },
    packaged: { type: 'boolean', default: false },
    /** Another checkout, for the tests. */
    root: { type: 'string' },
  },
});
const ROOT = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
const DIST = join(ROOT, 'dist');
const dry = values['dry-run'];
const version = (positionals[0] ?? '').replace(/^v/, '');

const say = (text = ''): void => void process.stdout.write(`${text}\n`);
function stop(reasons: readonly string[], heading: string): never {
  process.stderr.write(`\n${heading}\n${reasons.map((reason) => `  - ${reason}\n`).join('')}`);
  process.exit(1);
}

const read = (name: string): string =>
  existsSync(join(ROOT, name)) ? readFileSync(join(ROOT, name), 'utf8') : '';

function git(...args: string[]): string {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr || result.error}`);
  return result.stdout.trimEnd();
}

// ------------------------------------------------------- GitHub's own tool

const tool = process.env.COMPLOT_GH || 'gh';
function gh(args: readonly string[], show = false): { ok: boolean; missing: boolean; out: string } {
  const [command, before] = /\.[cm]?[jt]s$/.test(tool) ? [process.execPath, [tool]] : [tool, []];
  const result = spawnSync(command, [...before, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', show ? 'inherit' : 'pipe'],
  });
  const missing = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
  return { ok: result.status === 0, missing, out: result.stdout ?? '' };
}

function field(text: string, name: string): unknown {
  try {
    return (JSON.parse(text) as Record<string, unknown>)[name];
  } catch {
    return undefined;
  }
}

function lookAtRemote(repository: string, commit: string): Remote {
  if (gh(['--version']).missing) return { tool: false };
  if (!gh(['auth', 'status']).ok) return { tool: true, signedIn: false };
  const seen = gh(['repo', 'view', repository, '--json', 'visibility']);
  const visibility = field(seen.out, 'visibility');
  const latest = field(
    gh(['release', 'view', '--repo', repository, '--json', 'tagName']).out,
    'tagName',
  );
  return {
    tool: true,
    signedIn: true,
    ...(seen.ok && typeof visibility === 'string' ? { visibility: visibility.toLowerCase() } : {}),
    commitThere: gh(['api', `repos/${repository}/commits/${commit}`, '--silent']).ok,
    alreadyReleased: gh(['release', 'view', tagOf(version), '--repo', repository]).ok,
    latest: typeof latest === 'string' ? latest.replace(/^v/, '') : null,
  };
}

// ------------------------------------------------------------- the package

async function sumOf(file: string, kind: 'sha256' | 'sha512'): Promise<string> {
  const hash = createHash(kind);
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest(kind === 'sha256' ? 'hex' : 'base64');
}

/** Left beside a package that passed its checks: which commit and which file it was. */
const PROOF = join(DIST, 'release.json');

function run(what: string, command: string): void {
  say(`\n${what}\n`);
  // One line of this file's own, run as in a terminal: `pnpm` is a script on Windows.
  const result = spawnSync(command, { cwd: ROOT, stdio: 'inherit', shell: true });
  if (result.status !== 0) stop([`"${command}" ended with ${result.status}`], 'Nothing published:');
}

// --------------------------------------------------------------- the steps

const manifest = JSON.parse(read('package.json') || '{}') as { version?: string };
const branch = git('branch', '--show-current') || 'none (a detached commit)';
const commit = git('rev-parse', 'HEAD');
const repository = repositoryOf(feedOf(process.env.MAIN_VITE_UPDATE_FEED, read('.env.package')));
const changelog = read('CHANGELOG.md');
const refused = refusals({
  version,
  packageVersion: manifest.version ?? 'no version',
  uncommitted: git('status', '--porcelain'),
  branch,
  changelog,
  repository,
});
const entry = changelogEntry(changelog, version);
if (refused.length > 0 || repository === null || entry === null) {
  stop(refused, `${version || 'A version'} cannot be released:`);
}

const remote = lookAtRemote(repository, commit);
const held = hindrances(version, branch, repository, remote);
if (held.length > 0 && !dry) stop(held, `${version} cannot be published now:`);

const installer = join(DIST, installerName(version));
if (values.packaged) {
  const proof = existsSync(PROOF) ? readFileSync(PROOF, 'utf8') : '';
  const same =
    field(proof, 'version') === version &&
    field(proof, 'commit') === commit &&
    existsSync(installer) &&
    field(proof, 'sha512') === (await sumOf(installer, 'sha512'));
  if (!same) {
    stop(['dist/ holds no package made and checked from this commit: leave --packaged out'], 'No:');
  }
} else {
  // An installer of another version in there would be taken for this one.
  rmSync(DIST, { recursive: true, force: true });
  run(`Packaging ${version}`, 'pnpm package');
  run('Checking the package, a whole update included', 'node scripts/package-check.ts --update');
  if (!existsSync(installer)) stop([`${installerName(version)} is not in dist/`], 'Nothing made:');
  if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain') !== '') {
    stop(['the files changed while they were packaged: run it again'], 'Nothing published:');
  }
  const proof = { version, commit, sha512: await sumOf(installer, 'sha512') };
  writeFileSync(PROOF, `${JSON.stringify(proof)}\n`);
}

const sha256 = await sumOf(installer, 'sha256');
const sumFile = `${installer}.sha256`;
writeFileSync(sumFile, `${sha256}  ${installerName(version)}\n`);
const notesFile = join(DIST, 'release-notes.md');
const notes = releaseNotes(entry, version, sha256);
writeFileSync(notesFile, notes);
const files = [installer, join(DIST, 'latest.yml'), sumFile];

const size = (file: string): string => {
  const bytes = statSync(file).size;
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${bytes} bytes`;
};
const page = `https://github.com/${repository}/releases/tag/${tagOf(version)}`;
const line = '-'.repeat(72);
say(`\n${line}`);
say(`Complot ${version}  →  ${page}`);
say(`  commit      ${git('log', '-1', '--format=%h  %s', commit)}  (${branch})`);
say(
  `  repository  ${
    remote.visibility === undefined
      ? 'not looked at'
      : remote.visibility === 'public'
        ? 'public: everyone can download it, and the app offers it from now on'
        : `${remote.visibility}: only its members see the release, and no app finds it until it is public`
  }`,
);
say('  files');
for (const file of files) say(`    ${size(file).padStart(10)}  ${file.slice(DIST.length + 1)}`);
say(`  SHA-256     ${sha256}`);
say(`\n${notes.trim().replace(/^/gm, '  | ')}`);
say(line);

const publish = publishArguments({ version, repository, commit, files, notesFile });
if (dry) {
  say('\nDry run: nothing was published. The last step would be:\n');
  say(`  gh ${publish.map((one) => (/\s/.test(one) ? `"${one}"` : one)).join(' ')}`);
  if (held.length > 0) {
    say('\nBefore the real run:');
    for (const reason of held) say(`  - ${reason}`);
  }
  process.exit(0);
}

const prompt = createInterface({ input: process.stdin, output: process.stdout });
// An input that ends without an answer is a no.
const ended = new Promise<string>((done) => prompt.once('close', () => done('')));
const typed = await Promise.race([
  prompt.question(`\nType ${version} to publish it, or press Enter to leave: `),
  ended,
]);
prompt.close();
if (typed.trim().replace(/^v/, '') !== version) {
  say('\nNothing was published. The package stays in dist/ (--packaged publishes it later).');
  process.exit(1);
}

if (!gh(publish, true).ok) {
  stop(
    [
      `see ${page.replace(/\/tag\/.*$/, '')}: delete a draft of ${tagOf(version)} if one was left`,
      `then: pnpm release ${version} --packaged`,
    ],
    'GitHub did not take it:',
  );
}

// What is there now, asked again.
const view = gh([
  'release',
  'view',
  tagOf(version),
  '--repo',
  repository,
  '--json',
  'isDraft,assets',
]);
const assets = (field(view.out, 'assets') ?? []) as { name?: string; size?: number }[];
const missing = files.filter(
  (file) =>
    !assets.some(
      (one) => one.name === file.slice(DIST.length + 1) && one.size === statSync(file).size,
    ),
);
if (field(view.out, 'isDraft') !== false || missing.length > 0) {
  stop(
    missing.map((file) => `not there, or not whole: ${file.slice(DIST.length + 1)}`),
    `Look at ${page}:`,
  );
}
say(`\nPublished: ${page}`);
say(
  remote.visibility === 'public'
    ? 'Every installed app finds it within four hours, or at its next start.'
    : 'No app finds it until the repository is public.',
);
