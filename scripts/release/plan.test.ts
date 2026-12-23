import { describe, expect, it } from 'vitest';
import {
  changelogEntry,
  type Facts,
  feedOf,
  hindrances,
  publishArguments,
  refusals,
  releaseNotes,
  repositoryOf,
} from './plan.ts';

const CHANGELOG = `# Changelog

## 0.3.0 (2027-01-02)

- One thing.
- Another.

## 0.2.9

## 0.2.8

- Older.
`;

const fine: Facts = {
  version: '0.3.0',
  packageVersion: '0.3.0',
  uncommitted: '',
  branch: 'main',
  changelog: CHANGELOG,
  repository: 'complot-labs/complot',
};

describe('a release', () => {
  it('takes its notes from the lines of its version alone', () => {
    expect(changelogEntry(CHANGELOG, '0.3.0')).toBe('- One thing.\n- Another.');
    expect(changelogEntry(CHANGELOG, '0.2.8')).toBe('- Older.');
    // A heading with nothing under it says nothing; a part of a number is not the number.
    expect(changelogEntry(CHANGELOG, '0.2.9')).toBeNull();
    expect(changelogEntry(CHANGELOG, '0.3')).toBeNull();
  });

  it('reads its repository from the one line that says where the app looks', () => {
    const file = '# words\nMAIN_VITE_UPDATE_FEED=https://github.com/complot-labs/complot\n';
    expect(repositoryOf(feedOf(undefined, file))).toBe('complot-labs/complot');
    expect(repositoryOf(feedOf('https://github.com/someone/fork.git', file))).toBe('someone/fork');
    expect(repositoryOf(feedOf('https://files.example.test/', file))).toBeNull();
    expect(repositoryOf(feedOf('none', file))).toBeNull();
    expect(repositoryOf(feedOf(undefined, ''))).toBeNull();
  });

  it('is refused for what is not committed, not written down or not this version', () => {
    expect(refusals(fine)).toEqual([]);
    expect(refusals({ ...fine, version: 'latest' })).toHaveLength(1);
    expect(refusals({ ...fine, packageVersion: '0.2.9' })[0]).toContain('package.json says 0.2.9');
    expect(refusals({ ...fine, uncommitted: ' M a.ts' })[0]).toContain('not committed');
    expect(refusals({ ...fine, version: '0.4.0' })).toHaveLength(2);
    expect(refusals({ ...fine, repository: null })).toHaveLength(1);
  });

  it('is not published over another, from a commit GitHub lacks, or older than the newest', () => {
    const good = {
      tool: true,
      signedIn: true,
      visibility: 'private',
      commitThere: true,
      alreadyReleased: false,
      latest: '0.2.9',
    };
    const why = (more: object, branch = 'main'): string =>
      hindrances('0.3.0', branch, 'a/b', { ...good, ...more }).join('; ');
    expect(why({})).toBe('');
    expect(why({ latest: null })).toBe('');
    expect(why({}, 'try')).toContain('main');
    expect(why({ tool: false })).toContain('winget install GitHub.cli');
    expect(why({ signedIn: false })).toContain('gh auth login');
    expect(why({ visibility: undefined })).toContain('could not be read');
    expect(why({ commitThere: false })).toContain('git push');
    expect(why({ alreadyReleased: true })).toContain('already published');
    expect(why({ latest: '0.3.1' })).toContain('newer');
  });

  it('says how to install it and the sum to compare, and publishes in one command', () => {
    const notes = releaseNotes('- One thing.', '0.3.0', 'ab12');
    expect(notes.startsWith('- One thing.')).toBe(true);
    expect(notes).toContain('Get-FileHash .\\ComplotDesktop-Setup-0.3.0.exe');
    expect(notes).toContain('\nab12\n');
    expect(
      publishArguments({
        version: '0.3.0',
        repository: 'a/b',
        commit: 'c0ffee',
        files: ['x.exe', 'latest.yml'],
        notesFile: 'n.md',
      }).join(' '),
    ).toBe(
      'release create v0.3.0 x.exe latest.yml --repo a/b --target c0ffee --title Complot 0.3.0 --notes-file n.md --latest',
    );
  });
});
