import type { Agent, AgentStatus } from '../../shared/agents';
import type { DeskTerminal, DeskTool } from '../../shared/desk';
import type { Language } from '../../shared/i18n';
import type { NotifyRequest, NotifyTarget } from '../../shared/notify';
import type { Project } from '../../shared/projects';
import type { Item, ProviderStatus, Thread } from '../../shared/sessions';
import { pocketStrings } from './strings';

/** Asks a domain what its own handler answers. */
export type Ask = (method: string, params: unknown) => Promise<unknown>;

export interface Words {
  readonly title: string;
  readonly body: string;
}

const ASKED = 40;

/** Who, and what kind of thing it is: all a notification on a locked screen may say. */
export async function wordsOf(
  { kind, target }: NotifyRequest,
  ask: Ask,
  language: Language,
): Promise<Words> {
  const s = pocketStrings[language];
  const plain = {
    needsYou: s.needs,
    done: s.done,
    failed: s.failed,
    routine: s.news,
    info: s.news,
  }[kind];
  if (target === null) return { title: s.computer, body: plain };

  const projectOf = async (id: string): Promise<string | null> => {
    const projects = (await ask('projects.list', undefined)) as readonly Project[];
    return projects.find((project) => project.id === id)?.name ?? null;
  };
  const joined = (...parts: (string | null)[]): string =>
    parts.filter((part) => part !== null && part !== '').join(' · ') || s.computer;

  const threadOf = async (id: string): Promise<Thread | null> =>
    (await ask('sessions.thread', { id })) as Thread | null;
  const homeOf = (thread: Thread | null): Promise<string | null> =>
    thread?.scope.kind === 'project' ? projectOf(thread.scope.projectId) : Promise.resolve(null);

  const said = async (at: NotifyTarget): Promise<Words> => {
    switch (at.kind) {
      case 'thread': {
        const thread = await threadOf(at.threadId);
        const tools = (await ask('sessions.providers', undefined)) as readonly ProviderStatus[];
        const tool = tools.find(({ id }) => id === thread?.providerId)?.name ?? null;
        const body = kind === 'needsYou' && thread !== null ? await asked(thread) : plain;
        return { title: joined(tool, await homeOf(thread)), body };
      }
      case 'agent': {
        const agents = (await ask('agents.list', undefined)) as readonly Agent[];
        const name = agents.find(({ id }) => id === at.agentId)?.name ?? null;
        if (kind !== 'needsYou') return { title: joined(name), body: plain };
        const statuses = (await ask('agents.statuses', undefined)) as readonly AgentStatus[];
        const waits = statuses.find(({ agentId }) => agentId === at.agentId)?.waitingFor;
        return {
          title: joined(name),
          body: waits === 'answer' ? s.asks : waits === 'review' ? s.asksLeave : plain,
        };
      }
      case 'desk': {
        const terminals = (await ask('desk.list', undefined)) as readonly DeskTerminal[];
        const terminal = terminals.find(({ id }) => id === at.id);
        const tools = (await ask('desk.tools', undefined)) as readonly DeskTool[];
        const tool = tools.find(({ id }) => id === terminal?.tool)?.name ?? s.terminal;
        const home = terminal === undefined ? null : await projectOf(terminal.projectId);
        return { title: joined(tool, home), body: plain };
      }
      case 'pullRequest':
        return {
          title: joined(s.pull(at.number), await homeOf(await threadOf(at.threadId))),
          body: kind === 'needsYou' ? s.needs : s.news,
        };
    }
  };

  const asked = async (thread: Thread): Promise<string> => {
    const page = (await ask('sessions.items', {
      threadId: thread.id,
      beforeSeq: null,
      limit: ASKED,
    })) as { readonly items: readonly Item[] };
    const type =
      page.items.findLast(
        (item) => item.kind === 'request' && item.request.id === thread.pendingRequestId,
      ) ?? null;
    if (type?.kind !== 'request') return plain;
    return { approval: s.asksLeave, question: s.asks, plan: s.plan }[type.request.type];
  };

  return said(target).catch(() => ({ title: s.computer, body: plain }));
}
