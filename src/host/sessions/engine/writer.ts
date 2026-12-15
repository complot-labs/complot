import type { Logger } from '../../../node/log';
import {
  type GenerateRequest,
  type GenerateResult,
  ownStatusOf,
  type ProviderId,
} from '../../../shared/sessions';
import type { SessionStrings } from '../strings';
import { errorText, type ProviderRegistry, withTimeout } from './providers';

export const GENERATE_TIMEOUT_MS = 30_000;

const LIMITS = {
  threadTitle: 60,
  branchName: 48,
  commitMessage: 72,
  pullRequest: 72,
} as const;

/**
 * One-shot writing (titles, branch names, commit and pull request text). Goes
 * to the chosen provider with a timeout and always falls back to a plain
 * answer that needs no model, so git actions never wait on one.
 */
export class Writer {
  readonly #providers: ProviderRegistry;
  readonly #choice: () => string;
  readonly #strings: () => SessionStrings;
  readonly #log: Logger;
  readonly #timeoutMs: number;

  constructor(options: {
    providers: ProviderRegistry;
    /** The `sessions.writerProvider` setting; empty for "the first ready one". */
    choice: () => string;
    strings: () => SessionStrings;
    log: Logger;
    timeoutMs?: number;
  }) {
    this.#providers = options.providers;
    this.#choice = options.choice;
    this.#strings = options.strings;
    this.#log = options.log;
    this.#timeoutMs = options.timeoutMs ?? GENERATE_TIMEOUT_MS;
  }

  /** The provider that would write right now, or null for the plain fallback. */
  writerId(): ProviderId | null {
    const usable = (id: ProviderId): boolean => {
      const status = this.#providers.status(id);
      // It writes in the tool's own home: its own account must be the one signed in.
      return (
        status !== undefined &&
        ownStatusOf(status).state === 'ready' &&
        // A tool that is updating is left alone (`ProviderRegistry.quiet`).
        !this.#providers.isQuiet(id) &&
        this.#providers.driver(id)?.generate !== undefined
      );
    };
    const chosen = this.#choice();
    if (chosen !== '' && usable(chosen)) return chosen;
    return this.#providers.ids().find(usable) ?? null;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const id = this.writerId();
    const driver = id === null ? undefined : this.#providers.driver(id);
    if (id !== null && driver?.generate !== undefined) {
      const started = Date.now();
      try {
        const result = await withTimeout(driver.generate(request), this.#timeoutMs);
        const tidy = tidyResult(request, result);
        if (tidy !== null) {
          this.#log.info('generated', {
            purpose: request.purpose,
            provider: id,
            ms: Date.now() - started,
          });
          return { ...tidy, source: 'model' };
        }
        this.#log.warn('generated text was empty; using the plain answer', {
          purpose: request.purpose,
          provider: id,
        });
      } catch (error) {
        this.#log.warn('generate failed; using the plain answer', {
          purpose: request.purpose,
          provider: id,
          error: errorText(error),
        });
      }
    }
    return { ...plainResult(request, this.#strings()), source: 'plain' };
  }
}

/** Cleans a model's answer to the shape each purpose needs; null when nothing usable is left. */
export function tidyResult(
  request: GenerateRequest,
  result: GenerateResult,
): GenerateResult | null {
  const title = firstLine(result.title);
  const body = result.body.trim();
  switch (request.purpose) {
    case 'threadTitle': {
      const text = clip(stripQuotes(title), LIMITS.threadTitle);
      return text === '' ? null : { title: text, body: '' };
    }
    case 'branchName': {
      const slug = slugify(title, LIMITS.branchName);
      return slug === '' ? null : { title: slug, body: '' };
    }
    case 'commitMessage':
    case 'pullRequest': {
      const text = clip(stripQuotes(title), LIMITS[request.purpose]);
      return text === '' ? null : { title: text, body };
    }
    default:
      return null;
  }
}

/** The answer that needs no model. */
export function plainResult(request: GenerateRequest, strings: SessionStrings): GenerateResult {
  const line = firstLine(request.input);
  switch (request.purpose) {
    case 'threadTitle':
      return { title: clip(line, LIMITS.threadTitle), body: '' };
    case 'branchName':
      return { title: slugify(line, LIMITS.branchName) || 'changes', body: '' };
    case 'commitMessage':
      return { title: strings.commitSubject(countFiles(request.input)), body: '' };
    case 'pullRequest':
      return { title: clip(line, LIMITS.pullRequest) || strings.untitled, body: '' };
    default:
      return { title: clip(line, 72), body: '' };
  }
}

export function firstLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== '') return trimmed;
  }
  return '';
}

/** Cuts at a word boundary and marks the cut. */
export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function slugify(text: string, max: number): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9/._-]+/g, '-')
    .replace(/[./_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max);
  const dash = cut.lastIndexOf('-');
  return (dash > max / 2 ? cut.slice(0, dash) : cut).replace(/-$/, '');
}

function stripQuotes(text: string): string {
  return text.replace(/^["'`*#\s]+|["'`*\s]+$/g, '').replace(/^title:\s*/i, '');
}

/** Files named in a diff or a status list. */
export function countFiles(input: string): number {
  const headers = input.match(/^diff --git /gm)?.length ?? 0;
  if (headers > 0) return headers;
  const lines = input.split(/\r?\n/).filter((line) => line.trim() !== '');
  return Math.max(1, lines.length);
}
