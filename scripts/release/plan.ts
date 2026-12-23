/**
 * What `pnpm release` works out before it touches anything: the version's
 * entry in CHANGELOG.md, the text and the files of the release, and the
 * command that publishes it. Pure, so it is tested on its own.
 */
import { isNewer, isVersion } from '../../src/shared/updates.ts';

/** The installer's name, as `artifactName` in electron-builder.yml writes it. */
export const installerName = (version: string): string => `ComplotDesktop-Setup-${version}.exe`;
export const tagOf = (version: string): string => `v${version}`;

/** `owner/repository` of a feed on the code host, or `null`: only there can this publish. */
export function repositoryOf(feed: string | null): string | null {
  return (
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/|$)/.exec(feed ?? '')?.[1] ?? null
  );
}

/** The feed a release build takes: the environment, else the one line of `.env.package`. */
export function feedOf(environment: string | undefined, envPackage: string): string | null {
  if (environment) return environment;
  return /^\s*MAIN_VITE_UPDATE_FEED\s*=\s*(\S+)\s*$/m.exec(envPackage)?.[1] ?? null;
}

/**
 * The lines under `## <version>` in the changelog, up to the next version.
 * `null` when there is no such heading, or nothing is said under it.
 */
export function changelogEntry(changelog: string, version: string): string | null {
  const lines = changelog.split(/\r?\n/);
  const heading = /^##\s+v?(\S+)/;
  const at = lines.findIndex((line) => heading.exec(line)?.[1] === version);
  if (at === -1) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => heading.test(line));
  const text = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  return text === '' ? null : text;
}

export interface Facts {
  readonly version: string;
  /** The version package.json carries. */
  readonly packageVersion: string;
  /** `git status --porcelain`, empty when everything is committed. */
  readonly uncommitted: string;
  readonly branch: string;
  readonly changelog: string;
  readonly repository: string | null;
}

/** Why this commit cannot be released as this version; empty when it can. */
export function refusals(facts: Facts): string[] {
  const { version } = facts;
  if (!isVersion(version)) {
    return [`"${version}" is not a version: write it as 0.2.22`];
  }
  const said: string[] = [];
  if (facts.packageVersion !== version) {
    said.push(
      `package.json says ${facts.packageVersion}: set its "version" to ${version} and commit it`,
    );
  }
  if (changelogEntry(facts.changelog, version) === null) {
    said.push(`CHANGELOG.md has no lines under "## ${version}": say there what changed`);
  }
  if (facts.uncommitted !== '') {
    const files = facts.uncommitted.split('\n');
    const more = files.length > 5 ? `\n    and ${files.length - 5} more` : '';
    said.push(
      `there is work that is not committed:\n    ${files.slice(0, 5).join('\n    ')}${more}`,
    );
  }
  if (facts.repository === null) {
    said.push('the update feed in .env.package is not a repository of github.com');
  }
  return said;
}

/** What GitHub knows, read with its own tool. `undefined`: it could not be asked. */
export interface Remote {
  readonly tool: boolean;
  readonly signedIn?: boolean;
  readonly visibility?: string;
  readonly commitThere?: boolean;
  readonly alreadyReleased?: boolean;
  /** The newest version published, `null` when there is none. */
  readonly latest?: string | null;
}

/** Why it cannot be published now. A dry run only says these. */
export function hindrances(
  version: string,
  branch: string,
  repository: string,
  remote: Remote,
): string[] {
  const said: string[] = [];
  if (branch !== 'main') said.push(`this is the branch ${branch}: releases are made from main`);
  if (!remote.tool) {
    said.push(
      'GitHub\u2019s command-line tool is not installed: winget install GitHub.cli, then gh auth login',
    );
    return said;
  }
  if (remote.signedIn !== true) {
    said.push('GitHub\u2019s command-line tool is not signed in: gh auth login');
    return said;
  }
  if (remote.visibility === undefined) {
    said.push(`${repository} could not be read with this account`);
    return said;
  }
  if (remote.commitThere !== true) said.push('this commit is not on GitHub yet: git push');
  if (remote.alreadyReleased === true) said.push(`${tagOf(version)} is already published`);
  else if (remote.latest && !isNewer(version, remote.latest)) {
    said.push(`${remote.latest} is published and is newer: no one would be offered ${version}`);
  }
  return said;
}

/** The page of the release: what changed, how to install it, and the sum to compare. */
export function releaseNotes(entry: string, version: string, sha256: string): string {
  const file = installerName(version);
  return `${entry}

## Install

Download \`${file}\` below and open it. It installs for your user only and asks for no administrator rights. If Complot is already installed, it updates itself.

The installer is not signed yet, so Windows may say it protected your PC: choose **More info**, then **Run anyway**. To see first that the file is the one published here, compare its SHA-256 in PowerShell:

\`\`\`powershell
Get-FileHash .\\${file}
\`\`\`

\`\`\`text
${sha256}
\`\`\`
`;
}

/** The arguments of GitHub's own tool. It uploads to a draft and publishes once all is there. */
export function publishArguments(options: {
  readonly version: string;
  readonly repository: string;
  readonly commit: string;
  readonly files: readonly string[];
  readonly notesFile: string;
}): string[] {
  const { version, repository, commit, files, notesFile } = options;
  return [
    'release',
    'create',
    tagOf(version),
    ...files,
    '--repo',
    repository,
    '--target',
    commit,
    '--title',
    `Complot ${version}`,
    '--notes-file',
    notesFile,
    '--latest',
  ];
}
