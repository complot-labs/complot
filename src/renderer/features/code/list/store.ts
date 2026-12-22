/**
 * Starting several threads from one list. The list goes to the host, which starts them a few at
 * a time; the board then shows the ones at work and the ones that wait.
 */
import type { TaskInput } from '../../../../shared/work';
import { MAX_TASKS } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { getSetting, setSetting } from '../../../lib/settings';
import { createStore, useStore } from '../../../lib/store';
import type { ComposerDraft } from '../../composer';
import { fromDraft, toMessage } from '../../composer/editor/doc';
import { type FirstMessage, leaveModes, rememberControls } from '../actions';
import { openBoard, putTasks } from '../board/store';
import { choices, codeData, resolveChoices } from '../state';
import { codeStrings } from '../strings';
import { readsAsList, tasksIn } from './parse';
import { listStrings } from './strings';

export interface ListOffer {
  /** Tasks the message reads as. */
  readonly count: number;
  /** The person took the offer: Send starts one thread per task. */
  readonly on: boolean;
}

const offer = createStore<ListOffer>({ count: 0, on: false });

export const useListOffer = (): ListOffer => useStore(offer);
export const listIsOn = (): boolean => offer.get().on;

export function setListOn(on: boolean): void {
  offer.set((now) => (now.on === on ? now : { ...now, on }));
}

/** The message changed: what it reads as now. A list that is on stays on while it has tasks. */
export function readDraft(draft: ComposerDraft | null): void {
  const none = { count: 0, on: false };
  offer.set((now) => {
    if (draft === null || draft.text.length > 60_000)
      return now.count === 0 && !now.on ? now : none;
    // Files and pictures belong to one message: with them there is no list.
    if (draft.chips.some((chip) => chip.kind !== 'text' && chip.kind !== 'mention')) {
      return now.count === 0 && !now.on ? now : none;
    }
    const { text } = toMessage(fromDraft(draft));
    if (!now.on && !readsAsList(text)) return now.count === 0 ? now : none;
    const count = tasksIn(text).length;
    const next = count < 2 ? none : { count, on: now.on };
    return next.count === now.count && next.on === now.on ? now : next;
  });
}

/** One thread per task on the tool the screen shows; then everything in progress. */
async function startTasks(
  tasks: readonly TaskInput[],
  controls: Readonly<Record<string, string>>,
  stay: boolean,
): Promise<void> {
  const s = currentStrings(listStrings);
  if (tasks.length > MAX_TASKS) throw new Error(s.tooMany(MAX_TASKS));
  const resolved = resolveChoices(
    codeData.get(),
    choices.get(),
    getSetting('code.lastProject'),
    getSetting('code.lastProvider'),
  );
  const { provider, project } = resolved;
  if (provider === null || provider.state !== 'ready' || project === null) {
    throw new Error(currentStrings(codeStrings).noTool);
  }
  const list = await host.call('work.startList', {
    projectId: project.id,
    baseRef: resolved.baseRef,
    providerId: provider.id,
    controls,
    tasks,
  });
  putTasks(list);
  setListOn(false);
  rememberControls(provider.id, controls);
  leaveModes(provider.id);
  void setSetting('code.lastProvider', provider.id);
  void setSetting('code.lastProject', project.id);
  if (!stay) openBoard(true);
}

/** Sends the message as a list. */
export function startList(
  message: FirstMessage,
  controls: Readonly<Record<string, string>>,
  stay: boolean,
): Promise<void> {
  if (message.attachments.length > 0) {
    return Promise.reject(new Error(currentStrings(listStrings).noFiles));
  }
  return startTasks(tasksIn(message.text), controls, stay);
}

// -------------------------------------------------------------------- issues

/** How much of an issue's text an agent starts with; the address has the rest. */
const ISSUE_TEXT = 6000;

export interface IssuesAsked {
  readonly projectId: string;
  readonly project: string;
  readonly controls: Readonly<Record<string, string>>;
}

const asked = createStore<IssuesAsked | null>(null);
export const useIssuesAsked = (): IssuesAsked | null => useStore(asked);
export const showIssues = (request: IssuesAsked): void => asked.set(request);
export const closeIssues = (): void => asked.set(null);

export function startIssues(
  issues: readonly { number: number; title: string; url: string; body: string }[],
  controls: Readonly<Record<string, string>>,
): Promise<void> {
  const s = currentStrings(listStrings);
  return startTasks(
    issues.map((issue) => {
      const body = issue.body.trim().slice(0, ISSUE_TEXT);
      const task = s.issueTask(issue.number, issue.title, issue.url);
      return {
        title: `#${issue.number} ${issue.title}`.slice(0, 200),
        text: body === '' ? task : `${task}\n\n${s.issueText}\n\n${body}`,
        issue: issue.number,
      };
    }),
    controls,
    false,
  );
}
