import type {
  Agent,
  AgentQuestion,
  AttentionItem,
  AttentionKind,
  Proposal,
} from '../../shared/agents';
import type { BrowserTab } from '../../shared/browser';
import type { Item, ProviderStatus, Thread } from '../../shared/sessions';
import type { RoutineRecord } from './routines';
import type { agentStrings } from './strings';

type Words = (typeof agentStrings)['en'];

/** Where the attention list reads from: rows the engine already keeps, never a poll. */
export interface AttentionSources {
  agents(): readonly Agent[];
  /** Questions waiting for the person (`waiting` or `open`), every agent. */
  questions(): readonly AgentQuestion[];
  /** The open notice of a question that outlived its call. */
  questionNotice(id: string): string | null;
  threads(agentId: string): readonly Thread[];
  /** The latest items of a conversation. */
  items(threadId: string): readonly Item[];
  tabs(agentId: string): readonly BrowserTab[];
  proposals(): readonly Proposal[];
  routines(): readonly RoutineRecord[];
  providers(): readonly ProviderStatus[];
  /** When a tool was first seen signed out (kept by the engine). */
  signedOutSince(providerId: string): number;
  words(): Words;
}

function clip(text: string, limit = 160): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
}

export function proposalSummary(proposal: Proposal): string {
  if (proposal.routine !== null) return proposal.routine.name;
  return proposal.agents.map((agent) => agent.name).join(', ');
}

export function proposalLine(words: Words, proposal: Proposal): string {
  const what = proposalSummary(proposal);
  if (proposal.kind === 'routine') return words.proposalRoutine(what);
  if (proposal.kind === 'agent') return words.proposalAgent(what);
  return words.proposalTeam(what);
}

/**
 * Everything that waits for the person across every agent, oldest first.
 * A question that is still a request in its conversation is listed once, as
 * the question; any other request in an agent's conversation is an approval.
 */
export function attentionItems(src: AttentionSources): AttentionItem[] {
  const words = src.words();
  const agents = src.agents();
  const known = new Set(agents.map((agent) => agent.id));
  const out: AttentionItem[] = [];
  const add = (item: Omit<AttentionItem, 'key'>) =>
    out.push({ key: `${item.kind}:${item.subjectId}`, ...item });

  const questions = src.questions().filter((q) => known.has(q.agentId));
  const asking = new Set(questions.filter((q) => q.state === 'waiting').map((q) => q.threadId));
  const requestItems = new Map<string, { itemId: string; at: number; title: string }>();
  for (const agent of agents) {
    for (const thread of src.threads(agent.id)) {
      // What its tool was asking when the app closed waits for the person as it did.
      if (thread.lapsed != null) {
        add({
          kind: 'approval',
          agentId: agent.id,
          threadId: thread.id,
          itemId: thread.lapsed.itemId,
          subjectId: thread.lapsed.requestId,
          since: thread.lapsed.at,
          text: clip(thread.lapsed.title),
        });
        continue;
      }
      if (thread.state !== 'waiting' || thread.pendingRequestId === null) continue;
      let found: { itemId: string; at: number; title: string } | null = null;
      for (const item of src.items(thread.id)) {
        if (item.kind === 'request' && item.request.id === thread.pendingRequestId) {
          found = { itemId: item.id, at: item.at, title: item.request.title };
        }
      }
      if (found !== null) requestItems.set(thread.id, found);
      if (asking.has(thread.id)) continue;
      add({
        kind: 'approval',
        agentId: agent.id,
        threadId: thread.id,
        itemId: found?.itemId ?? null,
        subjectId: thread.pendingRequestId,
        since: found?.at ?? thread.updatedAt,
        text: clip(found?.title ?? thread.title),
      });
    }
  }
  for (const question of questions) {
    const itemId =
      question.state === 'open'
        ? src.questionNotice(question.id)
        : (requestItems.get(question.threadId)?.itemId ?? null);
    add({
      kind: 'question',
      agentId: question.agentId,
      threadId: question.threadId,
      itemId,
      subjectId: question.id,
      since: question.askedAt,
      text: clip(question.text),
    });
  }
  for (const agent of agents) {
    if (!agent.tools.browser) continue;
    for (const tab of src.tabs(agent.id)) {
      if (tab.request === null) continue;
      add({
        kind: 'takeOver',
        agentId: agent.id,
        threadId: null,
        itemId: null,
        subjectId: tab.id,
        since: tab.request.at,
        text: clip(words.waitTakeOver(tab.request.reason)),
      });
    }
  }
  for (const proposal of src.proposals()) {
    if (proposal.state !== 'open' || !known.has(proposal.agentId)) continue;
    add({
      kind: 'proposal',
      agentId: proposal.agentId,
      threadId: proposal.threadId,
      itemId: proposal.itemId,
      subjectId: proposal.id,
      since: proposal.createdAt,
      text: clip(proposalLine(words, proposal)),
    });
  }
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  for (const routine of src.routines()) {
    const agent = byId.get(routine.agentId);
    if (agent === undefined || routine.active || routine.pausedReason !== 'failures') continue;
    add({
      kind: 'routinePaused',
      agentId: agent.id,
      threadId: routine.threadId ?? agent.mainThreadId,
      itemId: null,
      subjectId: routine.id,
      since: routine.updatedAt,
      text: clip(words.waitRoutine(routine.name)),
    });
  }
  for (const provider of src.providers()) {
    if (provider.state !== 'signedOut') continue;
    const needing = agents.filter((agent) => agent.providerId === provider.id && !agent.paused);
    const first = needing[0];
    if (first === undefined) continue;
    add({
      kind: 'signedOut',
      agentId: first.id,
      threadId: first.mainThreadId,
      itemId: null,
      subjectId: provider.id,
      since: src.signedOutSince(provider.id),
      text: clip(words.waitSignedOut(provider.name, needing.map((a) => a.name).join(', '))),
    });
  }
  return out.sort((a, b) => a.since - b.since || a.key.localeCompare(b.key));
}

/** How many of each kind. */
export function attentionCounts(items: readonly AttentionItem[]): Record<AttentionKind, number> {
  const counts: Record<AttentionKind, number> = {
    question: 0,
    approval: 0,
    takeOver: 0,
    proposal: 0,
    routinePaused: 0,
    signedOut: 0,
    decide: 0,
    ready: 0,
    failed: 0,
  };
  for (const item of items) counts[item.kind]++;
  return counts;
}
