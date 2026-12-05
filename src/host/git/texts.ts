import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommitMessage, DiffFile } from '../../shared/git';
import type { GenerateRequest, GenerateResult } from '../../shared/sessions';
import { slugify } from './branches';

/**
 * Names and messages for the ship action. A model writes them when the
 * sessions engine offers `generate`; otherwise (or when it fails or is slow)
 * plain texts are built from the change itself, so shipping never waits on a
 * model and never stops for lack of one.
 */

export interface TextWriter {
  generate(request: GenerateRequest): Promise<GenerateResult>;
}

export interface ChangeDigest {
  readonly branch: string | null;
  readonly files: readonly DiffFile[];
  /** Unified patch of the change, bounded. */
  readonly patch: string;
  /** The last commit subjects of the repository, for style. */
  readonly recentSubjects: readonly string[];
  /** Subjects of the commits the pull request would carry. */
  readonly branchCommits: readonly string[];
  /** The repository's pull request template, when it has one. */
  readonly template: string | null;
}

const LIMITS = { files: 8_000, patch: 50_000, prPatch: 60_000, template: 8_000 };
const GENERATE_TIMEOUT_MS = 35_000;

export async function readPullRequestTemplate(root: string): Promise<string | null> {
  const candidates = [
    '.github/pull_request_template.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    'pull_request_template.md',
    'PULL_REQUEST_TEMPLATE.md',
    'docs/pull_request_template.md',
    'docs/PULL_REQUEST_TEMPLATE.md',
  ];
  for (const candidate of candidates) {
    try {
      const text = await readFile(join(root, candidate), 'utf8');
      if (text.trim() !== '') return text.slice(0, LIMITS.template);
    } catch {
      // Not there.
    }
  }
  return null;
}

function fileLines(files: readonly DiffFile[]): string {
  const lines = files.map((file) => {
    const counts = file.binary ? 'binary' : `+${file.added ?? '?'} -${file.removed ?? '?'}`;
    const name = file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path;
    return `${file.status} ${name} (${counts})`;
  });
  return bounded(lines.join('\n'), LIMITS.files);
}

function bounded(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n[… cut at ${limit} characters]` : text;
}

export function commitInput(digest: ChangeDigest): string {
  return [
    `Branch: ${digest.branch ?? '(detached)'}`,
    digest.recentSubjects.length > 0
      ? `Recent commit subjects in this repository (match their style):\n${digest.recentSubjects.map((s) => `- ${s}`).join('\n')}`
      : '',
    `Changed files:\n${fileLines(digest.files)}`,
    `Patch:\n${bounded(digest.patch, LIMITS.patch)}`,
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

export function branchInput(digest: ChangeDigest, subject: string | null): string {
  return [
    subject ? `Commit subject: ${subject}` : '',
    `Changed files:\n${fileLines(digest.files)}`,
    `Patch:\n${bounded(digest.patch, 8_000)}`,
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

export function pullRequestInput(digest: ChangeDigest): string {
  return [
    `Branch: ${digest.branch ?? ''}`,
    `Commits:\n${digest.branchCommits.map((s) => `- ${s}`).join('\n')}`,
    `Changed files:\n${fileLines(digest.files)}`,
    `Patch:\n${bounded(digest.patch, LIMITS.prPatch)}`,
    digest.template
      ? `Pull request template of this repository (follow it):\n${digest.template}`
      : '',
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

// ------------------------------------------------------------- plain texts

function shortName(path: string): string {
  return path.split('/').at(-1) ?? path;
}

export function plainCommitMessage(files: readonly DiffFile[]): CommitMessage {
  if (files.length === 0) return { subject: 'Update files', body: '' };
  if (files.length === 1) {
    const file = files[0] as DiffFile;
    const name = shortName(file.path);
    switch (file.status) {
      case 'added':
        return { subject: `Add ${name}`, body: '' };
      case 'deleted':
        return { subject: `Delete ${name}`, body: '' };
      case 'renamed':
        return { subject: `Rename ${shortName(file.oldPath ?? file.path)} to ${name}`, body: '' };
      default:
        return { subject: `Update ${name}`, body: '' };
    }
  }
  const folders = new Set(files.map((file) => file.path.split('/').slice(0, -1).join('/')));
  const [onlyFolder] = folders;
  const subject =
    folders.size === 1 && onlyFolder
      ? `Update ${files.length} files in ${onlyFolder}`
      : `Update ${files.length} files`;
  const listed = files.slice(0, 20).map((file) => `- ${file.path}`);
  if (files.length > 20) listed.push(`- and ${files.length - 20} more`);
  return { subject, body: listed.join('\n') };
}

export function plainBranchName(
  subject: string | null,
  files: readonly DiffFile[],
  now = new Date(),
): string {
  const fromSubject = subject ? slugify(subject, 40) : '';
  if (fromSubject !== '') return fromSubject;
  const first = files[0];
  if (first) {
    const stem = shortName(first.path).replace(/\.[^.]+$/, '');
    const slug = slugify(`update-${stem}`, 40);
    if (slug !== '') return slug;
  }
  const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return `update-${stamp}`;
}

export function plainPullRequest(
  branch: string,
  commits: readonly string[],
  template: string | null,
): { title: string; body: string } {
  const title =
    commits.length === 1 && commits[0] ? commits[0] : humanize(branch.split('/').at(-1) ?? branch);
  const list = commits.slice(0, 30).map((subject) => `- ${subject}`);
  if (commits.length > 30) list.push(`- and ${commits.length - 30} more`);
  const summary = list.length > 0 ? `## Changes\n\n${list.join('\n')}` : '';
  const body = template
    ? [summary, template.trim()].filter((part) => part !== '').join('\n\n')
    : summary;
  return { title, body };
}

function humanize(slug: string): string {
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words === '' ? 'Update' : words.charAt(0).toUpperCase() + words.slice(1);
}

// ------------------------------------------------------------- generation

/** Asks the writer, bounded in time; `null` when there is none or it fails. */
export async function generateOrNull(
  writer: TextWriter | null,
  request: GenerateRequest,
  signal?: AbortSignal,
): Promise<GenerateResult | null> {
  if (writer === null) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), GENERATE_TIMEOUT_MS);
      signal?.addEventListener('abort', () => resolve(null), { once: true });
    });
    const result = await Promise.race([writer.generate(request), timeout]);
    if (result === null || typeof result.title !== 'string' || result.title.trim() === '')
      return null;
    // The engine answered without a model: the plain texts here know the change better.
    if (result.source === 'plain') return null;
    return {
      title: result.title.trim(),
      body: typeof result.body === 'string' ? result.body.trim() : '',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function cleanSubject(subject: string): string {
  const line = subject.split(/\r?\n/)[0]?.trim() ?? '';
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}
