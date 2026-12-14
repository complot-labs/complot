/**
 * The chief's greeting as it is drawn in its conversation: its face in the
 * mood of the moment beside its words, and under them each thing it named as
 * a row one click away. The rows are drawn from the facts the app gathered,
 * never from the words alone, so a greeting can name nothing that is not there.
 */
import {
  type Greeting,
  type GreetingMood,
  greetingParts,
  type PresenceFact,
} from '../../../../shared/presence';
import { useStrings } from '../../../lib/i18n';
import { Icon, type IconName } from '../../../ui/Icon';
import { Face, type FaceState } from '../../motif/face/Face';
import { openThing } from '../../notify';
import { Prose } from '../../thread';
import { AgentFace } from '../AgentFace';
import { agentColor } from '../colors';
import { useRoom } from '../room-context';
import { agentOf, useAgents } from '../store';
import { openAt } from '../team';
import { plainLine } from '../text';
import { presenceStrings } from './strings';
import './presence.css';

/** The face a mood shows: pleased on a fresh start, attentive when something asks for the person. */
const MOOD_FACE: Readonly<Record<GreetingMood, FaceState>> = {
  glad: 'done',
  keen: 'listening',
  calm: 'idle',
};

/** The chief's face at the greeting's start, as a still portrait in its mood. */
export function MoodFace({ greeting }: { readonly greeting: Greeting }) {
  const { agent } = useRoom();
  return (
    <span className="pr-face" data-mood={greeting.mood}>
      <Face
        seed={agent.faceSeed}
        color={agentColor(agent.color)}
        size={24}
        state={MOOD_FACE[greeting.mood]}
        still
      />
    </span>
  );
}

const CODE_ICON: Partial<Record<PresenceFact['kind'], IconName>> = {
  codeWaiting: 'ask-waits',
  codeDone: 'circle-check',
  codeFailed: 'circle-alert',
  codeShip: 'git-commit',
};

function FactRow({ fact }: { readonly fact: PresenceFact }) {
  const s = useStrings(presenceStrings);
  const state = useAgents();
  // A reply waits in the chief's own conversation: its mark is the mail's, not the chief's face.
  const agent =
    fact.place.kind === 'agent' && fact.kind !== 'draft'
      ? agentOf(state, fact.place.agentId)
      : null;
  const kindWords = (() => {
    switch (fact.kind) {
      case 'codeShip':
        return s.codeShip(fact.count ?? 0);
      case 'draft':
        return s.draft(fact.about);
      default:
        return s[fact.kind];
    }
  })();
  // The line is the thing itself (the question, the thread, the reply's subject); the meta says
  // what kind of thing and whose, once.
  const line =
    fact.source === 'code'
      ? fact.about
      : fact.kind === 'draft'
        ? (fact.detail ?? fact.about)
        : (fact.detail ?? fact.about);
  const meta =
    fact.source === 'code'
      ? [kindWords, fact.detail ?? s.code]
      : fact.kind === 'draft'
        ? [kindWords]
        : [kindWords, fact.about];
  const open = () => {
    const place = fact.place;
    if (place.kind === 'thread') {
      openThing({ kind: 'thread', threadId: place.threadId });
      return;
    }
    openAt(place.agentId, place.threadId, place.itemId);
  };
  return (
    <li>
      <button
        type="button"
        className="ch-jump pr-item"
        data-kind={fact.kind}
        data-fact={fact.tag}
        onClick={open}
      >
        {agent !== null ? (
          <AgentFace agent={agent} size={20} still hint={false} />
        ) : (
          <span className="pr-item-mark">
            <Icon
              name={fact.kind === 'draft' ? 'mail' : (CODE_ICON[fact.kind] ?? 'code')}
              size={14}
            />
          </span>
        )}
        <span className="ch-jump-text">
          <span className="ch-jump-line">{plainLine(line)}</span>
          <span className="ch-jump-meta">
            {meta.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
        </span>
        <Icon name="arrow-up-right" size={14} className="ch-jump-go" />
      </button>
    </li>
  );
}

/** The greeting's words, without the lines that only cite facts, then the facts it named. */
export function GreetingBody({
  greeting,
  text,
  streaming,
}: {
  readonly greeting: Greeting;
  readonly text: string;
  readonly streaming: boolean;
}) {
  // While it streams, the words come as written; the rows and what follows them come at the end.
  const { words, items, after } = greetingParts(text, greeting.facts);
  return (
    <div className="pr-greeting" data-greeting={greeting.id} data-items={items.length}>
      <Prose text={words} streaming={streaming} className="pr-words" />
      {!streaming && items.length > 0 && (
        <ul className="ch-jumps pr-items">
          {items.map((fact) => (
            <FactRow key={fact.key} fact={fact} />
          ))}
        </ul>
      )}
      {!streaming && after !== '' && <Prose text={after} streaming={false} className="pr-words" />}
    </div>
  );
}
