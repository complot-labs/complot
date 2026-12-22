/**
 * The conversation so far, for a new session of a tool that cannot resume it: the one an agent
 * moved to (another tool), and the one that replaces a session the tool lost (`#renewLost`).
 *
 * Every line comes from the thread, in order: what was said to the agent and what it answered,
 * in their own words; what it did, one line a step (files, commands, pages, messages it sent);
 * what it asked and was told. Nothing is summarised by a model. Earlier pictures and files are
 * named, never sent again. A Code thread's new session hears first where the work stands: the
 * folder, the branch and every file the thread has changed so far, by name (`where`).
 *
 * The budget (`CARRY_BUDGET`, characters) fits the smallest window a tool may have: 24,000
 * characters are about 6,000 tokens, which leaves room in a 32,000-token window for the fixed
 * instructions, the agent's memories, the tools' definitions and the answer. Over it, older
 * exchanges are shortened first, then left out (one line says how many); the last ones stay whole.
 * What is cut is cut for the tool only: the conversation on screen keeps every item.
 */
import type { Translation } from '../../shared/i18n';
import type { Attachment, Item, ToolCall } from '../../shared/sessions';
import type { CarryContext, CarryFile } from '../sessions/engine/service';
import type { limitsStrings } from './strings';

type Words = Translation<(typeof limitsStrings)['en']>;

/** Characters of conversation a new session hears at most (see the header). */
export const CARRY_BUDGET = 24_000;
/** The last exchanges kept whole while older ones are shortened. */
const KEEP_WHOLE = 2;
/** A message of an older exchange, shortened. */
const SHORT = 400;
/** Steps listed per exchange; past that, a count. */
const STEPS = 12;
const SHORT_STEPS = 3;
/** One step's line. */
const STEP = 200;
/** Changed files named one by one; past that, a count. */
const FILES = 80;

type UserItem = Extract<Item, { kind: 'user' }>;

interface Exchange {
  readonly said: { readonly who: string; readonly text: string }[];
  readonly steps: string[];
  readonly answers: string[];
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, Math.max(0, max - 1))}…`;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Who said a message, and its words as a person reads them. */
function speaker(item: UserItem, words: Words): { who: string; text: string } {
  const origin = item.origin ?? null;
  const said = (origin !== null && 'said' in origin ? origin.said : null) ?? null;
  const text = said !== null && said.trim() !== '' ? said : item.text;
  switch (origin?.kind) {
    case 'agent':
      return { who: words.carryAgent(origin.name), text };
    case 'routine':
      return { who: words.carryRoutine(origin.name), text };
    case 'watch':
      return { who: words.carryWatch(origin.app), text };
    case 'room':
      return { who: words.carryRoom(origin.name ?? words.carryPerson, origin.room), text };
    case 'answer':
      return { who: words.carryAnswer, text };
    // The app's own: a plan that wakes the chief, work in Code that came back.
    case 'goal':
    case 'code':
      return { who: words.carryAgent('Complot'), text };
    default:
      return { who: words.carryPerson, text };
  }
}

function attachmentName(attachment: Attachment, words: Words): string {
  if (attachment.kind === 'selection') {
    return words.carrySelection(attachment.path, attachment.startLine, attachment.endLine);
  }
  return attachment.name;
}

function stepLine(tool: ToolCall, words: Words): string {
  const detail = tool.detail;
  let line: string;
  switch (detail?.type) {
    case 'edit':
      line = words.briefEdited(detail.path, detail.added, detail.removed);
      break;
    case 'command':
      line = words.carryRan(oneLine(detail.command));
      break;
    case 'read':
      line = words.carryRead(detail.path);
      break;
    case 'search':
      line = words.carrySearched(detail.query);
      break;
    case 'fetch':
      line = words.carryOpened(detail.url);
      break;
    default: {
      const title = oneLine(tool.title);
      line = title === '' || title === tool.name ? tool.name : `${tool.name}: ${title}`;
    }
  }
  const end =
    tool.status === 'failed'
      ? words.carryFailed
      : tool.status === 'denied'
        ? words.carryRefused
        : '';
  return clip(line, STEP) + end;
}

/** The thread's items grouped by turn, in order; notices and reasoning are not part of it. */
function exchanges(items: readonly Item[], words: Words): Exchange[] {
  const out: Exchange[] = [];
  const byTurn = new Map<string, Exchange>();
  const of = (turnId: string | null): Exchange => {
    const key = turnId ?? '';
    let exchange = byTurn.get(key);
    if (exchange === undefined || turnId === null) {
      exchange = { said: [], steps: [], answers: [] };
      out.push(exchange);
      if (turnId !== null) byTurn.set(key, exchange);
    }
    return exchange;
  };
  for (const item of items) {
    switch (item.kind) {
      case 'user': {
        const { who, text } = speaker(item, words);
        const names = item.attachments.map((a) => attachmentName(a, words));
        const body = [
          text.trim(),
          ...(names.length === 0 ? [] : [`(${words.carryAttached(names.join(', '))})`]),
        ]
          .filter((part) => part !== '')
          .join('\n');
        if (body !== '') of(item.turnId).said.push({ who, text: body });
        break;
      }
      case 'text':
        if (item.text.trim() !== '' && item.turnId !== null) {
          of(item.turnId).answers.push(item.text.trim());
        }
        break;
      case 'tool':
        // A sub-agent's own calls are its business; the call that started it is the step.
        if (item.turnId !== null && item.tool.parentItemId === null) {
          of(item.turnId).steps.push(stepLine(item.tool, words));
        }
        break;
      case 'request': {
        if (item.turnId === null) break;
        const request = item.request;
        const secret = request.questions.some((q) => q.secret === true);
        const answer =
          request.state === 'answered' && !secret
            ? (request.note ?? request.answeredWith ?? null)
            : null;
        of(item.turnId).steps.push(clip(words.carryAsked(oneLine(request.title), answer), STEP));
        break;
      }
      default:
        break;
    }
  }
  return out.filter((e) => e.said.length + e.steps.length + e.answers.length > 0);
}

function render(exchange: Exchange, words: Words, short: boolean): string {
  const cap = (text: string) => (short ? clip(text, SHORT) : text);
  const parts: string[] = [];
  for (const said of exchange.said) parts.push(`### ${said.who}\n\n${cap(said.text)}`);
  if (exchange.steps.length > 0 || exchange.answers.length > 0) {
    const limit = short ? SHORT_STEPS : STEPS;
    const steps = exchange.steps.slice(0, limit).map((line) => `- ${line}`);
    if (exchange.steps.length > limit) {
      steps.push(`- ${words.carryMore(exchange.steps.length - limit)}`);
    }
    const answer = exchange.answers.join('\n\n');
    const body = [steps.join('\n'), answer === '' ? '' : cap(answer)].filter((p) => p !== '');
    parts.push(`### ${words.carryYou}\n\n${body.join('\n\n')}`);
  }
  return parts.join('\n\n');
}

/** A path as the folder's own: relative to it when it is inside it, with forward slashes. */
function inFolder(path: string, folder: string | null): string {
  const slashed = path.replace(/\\/g, '/');
  if (folder === null) return slashed;
  const root = folder.replace(/\\/g, '/').replace(/\/+$/, '');
  const prefix = `${root}/`;
  return slashed.toLowerCase().startsWith(prefix.toLowerCase())
    ? slashed.slice(prefix.length)
    : slashed;
}

/** The files the tool edited in the thread, each once, when nobody can say better. */
function editedFiles(items: readonly Item[], folder: string | null): CarryFile[] {
  const seen = new Set<string>();
  const out: CarryFile[] = [];
  for (const item of items) {
    if (item.kind !== 'tool' || item.tool.status !== 'done') continue;
    const detail = item.tool.detail;
    if (detail?.type !== 'edit') continue;
    const path = inFolder(detail.path, folder);
    if (seen.has(path)) continue;
    seen.add(path);
    out.push({ path, status: 'modified' });
  }
  return out;
}

/** "Where the work stands": the folder, the branch and the files changed so far, by name. */
function whereBlock(where: CarryContext, items: readonly Item[], words: Words): string {
  const lines: string[] = [];
  if (where.folder !== null) lines.push(words.carryFolder(where.folder));
  if (where.branch !== null) lines.push(words.carryBranch(where.branch));
  const files = where.files ?? editedFiles(items, where.folder);
  const head = [`## ${words.carryWhere}`, ...(lines.length === 0 ? [] : [lines.join('\n')])];
  if (files.length === 0) return [...head, words.briefNothing].join('\n\n');
  const named = files.slice(0, FILES).map((file) => {
    const mark =
      file.status === 'added'
        ? words.carryFileAdded
        : file.status === 'deleted'
          ? words.carryFileDeleted
          : '';
    return `- ${file.path}${mark}`;
  });
  if (files.length > FILES) named.push(`- ${words.carryFilesMore(files.length - FILES)}`);
  return [...head, `${words.carryFiles}\n${named.join('\n')}`].join('\n\n');
}

export interface TranscriptInput {
  /** The thread's items before the new message, oldest first. */
  readonly items: readonly Item[];
  readonly words: Words;
  /** The opening lines (why a new session hears this). */
  readonly intro: string;
  /**
   * Where the work stands (a Code thread's folder, branch and changed files), said before the
   * conversation and never cut by the budget; left out when `null`.
   */
  readonly where?: CarryContext | null;
  /** Characters at most; `CARRY_BUDGET` when left out. */
  readonly budget?: number;
}

/** `null` when nothing was said in the thread yet. */
export function buildTranscript({
  items,
  words,
  intro,
  where = null,
  budget = CARRY_BUDGET,
}: TranscriptInput): string | null {
  const all = exchanges(items, words);
  if (all.length === 0) return null;
  const edited =
    items.some(
      (item) =>
        item.kind === 'tool' && item.tool.detail?.type === 'edit' && item.tool.status === 'done',
    ) || (where?.files?.length ?? 0) > 0;
  const tail = [...(edited ? [words.briefCheck] : []), words.carryNoRedo].join('\n\n');
  const stands = where === null ? [] : [whereBlock(where, items, words)];
  const opening = [intro, ...stands].join('\n\n');
  const frame = `${opening}\n\n## ${words.carryHeading}\n\n\n\n${tail}`.length;

  const short = all.map(() => false);
  let first = 0;
  const blocks = () => all.slice(first).map((e, i) => render(e, words, short[first + i] ?? false));
  const size = () =>
    frame + blocks().join('\n\n').length + (first > 0 ? words.carryLeftOut(first).length + 2 : 0);

  const whole = Math.max(0, all.length - KEEP_WHOLE);
  // Older exchanges shortened first, oldest first; then left out, oldest first.
  for (let i = 0; i < whole && size() > budget; i++) short[i] = true;
  while (first < whole && size() > budget) first++;
  let body = blocks();
  if (size() > budget) {
    // The last exchanges alone are past the budget: each keeps its share, from its start.
    const share = Math.max(SHORT, Math.floor((budget - frame) / Math.max(1, body.length)));
    body = body.map((block) => clip(block, share));
  }
  const left = first > 0 ? [words.carryLeftOut(first)] : [];
  return [opening, `## ${words.carryHeading}`, ...left, ...body, tail].join('\n\n');
}
