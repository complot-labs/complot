import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * `pnpm release` on a repository made for the test, with a stand-in of
 * GitHub's command-line tool that writes down what it was asked and publishes
 * nothing. The package is a few bytes, said to be made and checked before
 * (`--packaged`): packaging itself is not run here.
 */
const SCRIPT = resolve(import.meta.dirname, '..', 'release.ts');
const VERSION = '0.3.0';
const FILE = `ComplotDesktop-Setup-${VERSION}.exe`;

const TOOL = `
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
const args = process.argv.slice(2);
const here = import.meta.dirname;
const asked = args.join(' ');
appendFileSync(join(here, 'asked.txt'), asked + '\\n');
const published = join(here, 'published.json');
const out = (value) => console.log(JSON.stringify(value));
if (asked === '--version' || asked === 'auth status') process.exit(0);
if (asked.startsWith('repo view')) out({ visibility: 'PRIVATE' });
else if (asked.startsWith('api repos/')) process.exit(0);
else if (asked.startsWith('release create')) {
  if (existsSync(join(here, 'refuse'))) process.exit(1);
  const files = args.slice(3, args.indexOf('--repo'));
  const assets = files.map((file) => ({ name: basename(file), size: statSync(file).size }));
  writeFileSync(published, JSON.stringify({ tagName: args[2], isDraft: false, assets }));
} else if (asked.startsWith('release view')) {
  if (!existsSync(published)) process.exit(1);
  console.log(readFileSync(published, 'utf8'));
} else process.exit(1);
`;

let root: string;
let tool: string;

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), 'complot-release-'));
  root = join(base, 'repo');
  tool = join(base, 'tool');
  mkdirSync(root);
  mkdirSync(tool);
  writeFileSync(join(tool, 'gh.mjs'), TOOL);
  writeFileSync(join(root, '.gitignore'), 'dist/\n');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: VERSION }));
  writeFileSync(join(root, 'CHANGELOG.md'), `# Changelog\n\n## ${VERSION}\n\n- A new thing.\n`);
  writeFileSync(
    join(root, '.env.package'),
    'MAIN_VITE_UPDATE_FEED=https://github.com/someone/app\n',
  );
  git('init', '-q', '-b', 'main');
  commit();
  prepare();
});

afterEach(() => rmSync(join(root, '..'), { recursive: true, force: true }));

function git(...args: string[]): string {
  const who = ['-c', 'user.name=Someone', '-c', 'user.email=someone@example.test'];
  return spawnSync('git', [...who, ...args], { cwd: root, encoding: 'utf8' }).stdout.trim();
}

function commit(): void {
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: a commit');
}

/** What packaging and its check leave behind. */
function prepare(): void {
  mkdirSync(join(root, 'dist'), { recursive: true });
  const bytes = 'an installer';
  writeFileSync(join(root, 'dist', FILE), bytes);
  writeFileSync(join(root, 'dist', 'latest.yml'), `version: ${VERSION}\n`);
  writeFileSync(
    join(root, 'dist', 'release.json'),
    JSON.stringify({
      version: VERSION,
      commit: git('rev-parse', 'HEAD'),
      sha512: createHash('sha512').update(bytes).digest('base64'),
    }),
  );
}

function release(args: string[], typed = ''): { status: number | null; out: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, COMPLOT_GH: join(tool, 'gh.mjs') };
  delete env.MAIN_VITE_UPDATE_FEED;
  const result = spawnSync(process.execPath, [SCRIPT, ...args, '--root', root], {
    encoding: 'utf8',
    input: typed,
    env,
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const published = (): boolean => existsSync(join(tool, 'published.json'));

// Each run starts node and git several times over: slow on a busy computer.
describe('pnpm release', { timeout: 120_000 }, () => {
  it('shows what it would publish, and publishes nothing, in a dry run', () => {
    const { status, out } = release([VERSION, '--packaged', '--dry-run']);
    expect(status, out).toBe(0);
    expect(out).toContain(`https://github.com/someone/app/releases/tag/v${VERSION}`);
    expect(out).toContain('- A new thing.');
    expect(out).toContain('private: only its members see the release');
    expect(out).toContain(createHash('sha256').update('an installer').digest('hex'));
    expect(readFileSync(join(tool, 'asked.txt'), 'utf8')).not.toContain('release create');
    expect(published()).toBe(false);
  });

  it('publishes the three files from this commit once the version is typed', () => {
    const { status, out } = release([VERSION, '--packaged'], `${VERSION}\n`);
    expect(status, out).toBe(0);
    expect(out).toContain('Published: ');
    const asked = readFileSync(join(tool, 'asked.txt'), 'utf8');
    expect(asked).toContain(`--target ${git('rev-parse', 'HEAD')} --title Complot ${VERSION}`);
    const { assets } = JSON.parse(readFileSync(join(tool, 'published.json'), 'utf8')) as {
      assets: { name: string }[];
    };
    expect(assets.map((one) => one.name)).toEqual([FILE, 'latest.yml', `${FILE}.sha256`]);
    expect(readFileSync(join(root, 'dist', `${FILE}.sha256`), 'utf8')).toMatch(
      /^[0-9a-f]{64} {2}ComplotDesktop-Setup-0\.3\.0\.exe\n$/,
    );
    // The same version a second time.
    const again = release([VERSION, '--packaged'], `${VERSION}\n`);
    expect(again.status).toBe(1);
    expect(again.out).toContain('already published');
  });

  it('publishes nothing when anything else is typed, or nothing', () => {
    for (const typed of ['yes\n', '']) {
      const { status, out } = release([VERSION, '--packaged'], typed);
      expect(status).toBe(1);
      expect(out).toContain('Nothing was published');
    }
    expect(published()).toBe(false);
  });

  it('refuses work that is not committed and a version nothing is said about', () => {
    writeFileSync(join(root, 'new.txt'), 'not committed');
    const dirty = release([VERSION, '--packaged', '--dry-run']);
    expect(dirty.status).toBe(1);
    expect(dirty.out).toContain('not committed');
    rmSync(join(root, 'new.txt'));
    const other = release(['0.4.0', '--dry-run']);
    expect(other.status).toBe(1);
    expect(other.out).toContain('package.json says 0.3.0');
    expect(other.out).toContain('CHANGELOG.md has no lines under "## 0.4.0"');
  });

  it('refuses a package made from another commit, or changed since', () => {
    writeFileSync(join(root, 'dist', FILE), 'another installer');
    expect(release([VERSION, '--packaged', '--dry-run']).out).toContain('leave --packaged out');
    prepare();
    writeFileSync(join(root, 'more.txt'), 'more');
    commit();
    expect(release([VERSION, '--packaged', '--dry-run']).out).toContain('leave --packaged out');
  });

  it('says what to do when GitHub did not take it', () => {
    writeFileSync(join(tool, 'refuse'), '');
    const { status, out } = release([VERSION, '--packaged'], `${VERSION}\n`);
    expect(status).toBe(1);
    expect(out).toContain(`pnpm release ${VERSION} --packaged`);
  });
});
