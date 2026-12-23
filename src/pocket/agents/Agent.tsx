import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { AgentFace } from '../../renderer/features/agents/AgentFace';
import { agentPaint } from '../../renderer/features/agents/colors';
import { withoutReadings } from '../../renderer/features/agents/goals/model';
import { withoutMovedQuestions } from '../../renderer/features/agents/model';
import { presenceStrings } from '../../renderer/features/agents/presence/strings';
import {
  askOfQuestions,
  foldQuietRuns,
  keepsReading,
  NOTIFIED,
  REFUSED,
  withAsides,
  withOwnLines,
  withoutActTwice,
} from '../../renderer/features/agents/reading/fold';
import { appStepOf } from '../../renderer/features/agents/reading/words';
import { agentOf, mainConversation, useAgents } from '../../renderer/features/agents/store';
import { agentsStrings } from '../../renderer/features/agents/strings';
import {
  callSaid,
  callWords,
  withoutAskedStep,
  withoutSaidTwice,
} from '../../renderer/features/agents/tool-words';
import { readThreadAgain, sendDrawn, useThreadItems } from '../../renderer/features/thread/items';
import type { NoticeItem, TimelineRow, UserItem } from '../../renderer/features/thread/model';
import { useLanguage, useStrings } from '../../renderer/lib/i18n';
import { useWindowVisibility } from '../../renderer/lib/visibility';
import { Icon, type IconName } from '../../renderer/ui/Icon';
import type { Agent } from '../../shared/agents';
import type { ReplyDraft } from '../../shared/presence';
import type { Attachment, ToolCall } from '../../shared/sessions';
import { Queue } from '../code/Thread';
import { openQuestion, putLetter, useLetters } from '../data';
import { host } from '../host';
import { open } from '../nav';
import { Ask } from '../parts/Ask';
import { Box } from '../parts/Box';
import { Head, Wide } from '../parts/bits';
import { answerRequest, Room, settleRequest, stopTurn } from '../parts/Room';
import { sayWhy } from '../parts/toast';
import { visible } from '../parts/visible';
import { useOpen } from '../road/watch';
import { pocketStrings } from '../strings';
import { answerQuestion, asRequest } from './AgentAsk';
import { AgentModel } from './AgentModel';

/** An agent: its conversation, what it asks, and the letters it wrote and does not send by itself. */
export function AgentScreen({ id }: { readonly id: string }) {
  const agent = agentOf(useAgents(), id);
  return agent === null ? null : <Open agent={agent} />;
}

function Open({ agent }: { readonly agent: Agent }) {
  const s = useStrings(pocketStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const state = useAgents();
  const { questions } = state;
  const status = state.statuses[agent.id];
  const thread = mainConversation(state, agent.id)?.thread ?? null;
  const threadId = thread?.id ?? null;
  const conversation = useThreadItems(threadId, keepsReading);
  useOpen('thread', threadId, 0);

  const visible = useWindowVisibility() === 'visible';
  const unread = thread?.unread === true;
  useEffect(() => {
    if (!visible || !unread || threadId === null) return;
    host
      .call('sessions.updateThread', {
        id: threadId,
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread: false,
      })
      .catch(() => undefined);
  }, [visible, unread, threadId]);

  const running =
    thread?.state === 'running' || thread?.state === 'waiting' || conversation.sending;
  // While it waits for the person its words are what they answer to: they stand as they are.
  const works = thread?.state === 'running' || conversation.sending;
  // The same reading as in the window: what it told the person as lines of its own, quiet runs of a
  // routine folded, nothing said twice.
  const items = useMemo(() => {
    const told = withoutAskedStep(
      withoutSaidTwice(
        withoutMovedQuestions(withoutReadings(conversation.items), questions, threadId),
      ),
    );
    const once = withoutActTwice(told, askOfQuestions(questions));
    return foldQuietRuns(withAsides(withOwnLines(once), works)).items;
  }, [conversation.items, questions, threadId, works]);

  const toolWords = useCallback(
    (tool: ToolCall) => {
      const named = callWords(tool, a);
      if (named !== null) return { ...named, said: callSaid(tool, a) };
      const step = appStepOf(tool, language);
      return step === null ? null : { name: step, target: null };
    },
    [a, language],
  );

  const send = async (text: string, attachments: readonly Attachment[]): Promise<boolean> => {
    const rests = threadId !== null && !running && (thread?.queued.length ?? 0) === 0;
    try {
      await sendDrawn(threadId, { text, attachments }, rests, (ids) =>
        host.call('agents.send', {
          agentId: agent.id,
          threadId,
          text,
          whenBusy: 'auto',
          attachments: [...attachments],
          ...ids,
        }),
      );
      return true;
    } catch (error) {
      sayWhy(error);
      return false;
    }
  };

  const provider = state.providers.find((one) => one.id === agent.providerId);
  return (
    <div className="pk-agent" style={agentPaint(agent.color)}>
      <Head
        title={agent.name}
        under={agent.role}
        face={<AgentFace agent={agent} status={status} size={32} hint={false} />}
      >
        {agent.tools.browser && (
          <button
            type="button"
            className="pk-head-act"
            aria-label={a.browser}
            onClick={() => open({ at: 'browser', id: agent.id })}
          >
            <Icon name="globe" size={20} />
          </button>
        )}
      </Head>
      {conversation.error !== null ? (
        <div className="pk-failed">
          <p>{conversation.error}</p>
          <Wide main onPress={() => threadId !== null && readThreadAgain(threadId)}>
            {s.tryAgain}
          </Wide>
        </div>
      ) : (
        <Room
          threadId={threadId ?? agent.id}
          items={items}
          running={running}
          cwd={agent.workspace}
          hasOlder={conversation.hasOlder}
          loadingOlder={conversation.loadingOlder}
          sends={conversation.sends}
          onAnswer={(id, answer) => threadId !== null && answerRequest(threadId, id, answer)}
          onSettle={(id, act, answer) =>
            threadId !== null && settleRequest(threadId, id, act, answer)
          }
          onStop={() => threadId !== null && stopTurn(threadId)}
          toolWords={toolWords}
          draw={drawRow}
        />
      )}
      <div className="pk-foot">
        {status?.waitingFor === 'takeOver' && (
          <button
            type="button"
            className="pk-next pk-web-next"
            onClick={() => open({ at: 'browser', id: agent.id })}
          >
            <Icon name="globe" size={16} />
            <span>{a.takeOverTitle(agent.name)}</span>
            <Icon name="chevron-right" size={14} />
          </button>
        )}
        {threadId !== null && (
          <Queue threadId={threadId} queued={thread?.queued ?? []} waits={false} />
        )}
        {agent.paused ? (
          <p className="pk-quiet">
            <Icon name="circle-pause" size={16} />
            {a.pausedLine(agent.name)}
          </p>
        ) : (
          <Box
            draftKey={`agent ${agent.id}`}
            hint={s.messageTo(agent.name)}
            pictures={provider?.capabilities.includes('images') === true}
            onSend={send}
            wide
            chips={<AgentModel agent={agent} providers={state.providers} />}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------- its own rows

/** What a phone draws in its own way: who woke the agent, its letters, its questions. */
function drawRow(row: TimelineRow, plain: ReactNode): ReactNode {
  if (row.kind === 'user') return <Heard item={row.item} plain={plain} />;
  if (row.kind === 'notice') return <Told item={row.item} plain={plain} />;
  if (row.kind === 'notices') {
    return row.items.map((item) => <Told key={item.id} item={item} plain={null} />);
  }
  return plain;
}

function Line({ icon, children }: { readonly icon: IconName; readonly children: ReactNode }) {
  return (
    <p className="pk-told">
      <Icon name={icon} size={16} />
      <span>{children}</span>
    </p>
  );
}

function Heard({ item, plain }: { readonly item: UserItem; readonly plain: ReactNode }) {
  const origin = item.origin ?? null;
  switch (origin?.kind) {
    case undefined:
      return plain;
    case 'answer':
      return <Said text={origin.said ?? item.text} />;
    case 'room':
      return origin.agentId === null ? (
        <Said text={origin.said} />
      ) : (
        <Line icon="users">
          <b>{origin.name}</b> {origin.said}
        </Line>
      );
    case 'agent':
      return (
        <Line icon="message-square">
          <b>{origin.name}</b> {origin.said ?? item.text}
        </Line>
      );
    case 'routine':
      return <Line icon="alarm-clock">{origin.name}</Line>;
    case 'watch':
      return (
        <Line icon="eye">
          {[origin.app, origin.change].filter((one) => one != null && one !== '').join(' · ')}
        </Line>
      );
    // The app's own words to the model: what the agent says next speaks for them.
    default:
      return null;
  }
}

function Said({ text }: { readonly text: string }) {
  return (
    <div className="th-user">
      <div className="th-user-line">
        <div className="th-user-bubble">
          <div className="th-user-text">{text}</div>
        </div>
      </div>
    </div>
  );
}

const TOLD: Readonly<Record<string, IconName>> = {
  [NOTIFIED]: 'bell',
  [REFUSED]: 'lock',
  memory: 'bookmark',
  delegation: 'send',
  routine: 'alarm-clock',
  watch: 'eye',
};

function Told({ item, plain }: { readonly item: NoticeItem; readonly plain: ReactNode }) {
  const a = useStrings(agentsStrings);
  const { questions } = useAgents();
  const letters = useLetters();
  const { notice } = item;
  const { subject } = notice;
  if (subject?.kind === 'question') {
    const question = questions[subject.id];
    if (openQuestion(question)) {
      return (
        <div className="pk-card pk-card-in">
          <Ask
            key={question.id}
            request={asRequest(question)}
            onAnswer={(answer) => answerQuestion(question, answer)}
          />
        </div>
      );
    }
  }
  if (subject?.kind === 'draft') {
    const letter = letters.get(subject.id);
    if (letter !== undefined) return <Letter letter={letter} />;
  }
  if (subject?.kind === REFUSED) return <Line icon="lock">{a.didRefuseCredential}</Line>;
  if (subject == null || notice.level !== 'info')
    return plain ?? <Line icon="info">{notice.text}</Line>;
  if (notice.text.trim() === '') return null;
  return <Line icon={TOLD[subject.kind] ?? 'info'}>{notice.text}</Line>;
}

/** A letter it wrote: read here, and sent only by the person's press. */
function Letter({ letter }: { readonly letter: ReplyDraft }) {
  const p = useStrings(presenceStrings);
  const s = useStrings(pocketStrings);
  const [busy, setBusy] = useState(false);
  const send = (): void => {
    setBusy(true);
    host
      .call('agents.sendDraft', { id: letter.id }, { timeoutMs: 60_000 })
      .then(putLetter)
      .catch(sayWhy)
      .finally(() => setBusy(false));
  };
  const sent = letter.state === 'sent';
  return (
    <div className="pk-card pk-card-in">
      <div className="pk-ask">
        <p className="pk-to">
          {p.to} <b>{visible(letter.to, s)}</b>
        </p>
        {letter.subject !== '' && <p className="pk-to">{visible(letter.subject, s)}</p>}
        <blockquote>{visible(letter.body, s)}</blockquote>
        {letter.state === 'failed' && letter.error !== null && (
          <p className="pk-why" data-tone="bad">
            {p.notSent(letter.error)}
          </p>
        )}
        {sent ? (
          <p className="pk-took">
            <Icon name="check" size={16} />
            <span>{s.sent}</span>
          </p>
        ) : (
          <div className="pk-options">
            <Wide main busy={busy || letter.state === 'sending'} onPress={send}>
              {letter.state === 'failed' ? p.sendAgain : p.send}
            </Wide>
          </div>
        )}
      </div>
    </div>
  );
}
