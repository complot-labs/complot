/**
 * The conversation over the agent's page, while the column beside it is
 * hidden: the latest messages in a corner of the page, the agent's state at
 * their foot, folded to one pill on the person's word, never by a timer. The
 * page is a native view drawn over everything of the window's, so the layer is
 * drawn by main as a small native view stacked on it (`src/main/browser/layer.ts`):
 * the page keeps its whole size, stays live, and takes the pointer everywhere
 * the layer is not. While the person only watches (the agent has the page,
 * which takes no input from them then), the layer covers the page and draws
 * the agent's pointer where it acts. This component draws nothing itself: it reads the
 * conversation, sends the model, and keeps what the person chose there.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Agent, AgentStatus } from '../../../../shared/agents';
import type { LayerModel } from '../../../../shared/layer';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { views } from '../../browser/views';
import { useConversation } from '../conversation';
import { headerState } from '../header-state';
import { agentsStrings } from '../strings';
import { lastAgentId, layerMessages, layerTone, unreadAfter } from './layer-model';
import { computerStrings } from './strings';

/** Per conversation, the agent's latest message the person has had in front of them. */
const seen = new Map<string, string | null>();

function readLook(): LayerModel['look'] {
  const root = document.documentElement;
  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(root.dataset)) {
    if (value !== undefined) data[key] = value;
  }
  return { data, style: root.style.cssText };
}

/** The window's appearance, as its root carries it: the layer's document takes the same. */
function useLook(): LayerModel['look'] {
  const [look, setLook] = useState(readLook);
  useEffect(() => {
    const observer = new MutationObserver(() => setLook(readLook()));
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, []);
  return look;
}

/** Kept apart from the stage's drawing, which runs again on every action of the agent's. */
export const StageLayer = memo(function StageLayer({
  agent,
  status,
  threadId,
  tabId,
  held,
  pointer,
  panel,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  readonly threadId: string | null;
  /** The page it floats over. */
  readonly tabId: string;
  /** The person holds the page: its turn waits on them, the page's pill says so. */
  readonly held: boolean;
  /** The agent works on this page: its pointer is on it (`pointerShown`). */
  readonly pointer: boolean;
  /** The conversation may be drawn over the page: the column beside it is hidden. */
  readonly panel: boolean;
}) {
  const c = useStrings(computerStrings);
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const folded = useSetting('workspace.computerLayerFolded');
  const side = useSetting('workspace.computerLayerSide');
  const { items, phase } = useConversation(threadId);
  const messages = useMemo(() => layerMessages(items), [items]);
  const look = useLook();

  // What the conversation held when the person first came here was theirs to read already.
  const key = threadId ?? '';
  const last = lastAgentId(messages);
  if (phase === 'ready' && !seen.has(key)) seen.set(key, last);
  const unread = folded ? unreadAfter(messages, seen.get(key) ?? null) : 0;
  useEffect(() => {
    if (!folded && phase === 'ready') seen.set(key, last);
  }, [folded, phase, key, last]);

  const state = headerState(status, s, language, held);
  // Watched, the layer is there for the agent's pointer even with nothing to say.
  const drawn = panel && messages.length > 0;
  const model: LayerModel | null =
    !drawn && held
      ? null
      : {
          watching: !held,
          pointer: pointer && !held,
          panel: drawn,
          folded,
          side,
          name: agent.name,
          color: agent.color,
          state: state === null ? null : { tone: layerTone(state.tone), words: state.words },
          unread,
          messages,
          words: {
            fold: c.layerFold,
            unfold: c.layerOpen,
            toStart: c.layerToStart,
            toEnd: c.layerToEnd,
            showAll: c.showAll,
            showLess: c.showLess,
            unread: c.unread,
            conversation: c.conversation,
          },
          look,
        };

  // Sent when something in it changed (words as they stream in, the state, a choice).
  const latest = useRef(model);
  latest.current = model;
  const sent = model === null ? '' : JSON.stringify(model);
  useEffect(() => {
    const now = latest.current;
    if (sent === '' || now === null) views.send({ type: 'layer', tabId: null, model: null });
    else views.send({ type: 'layer', tabId, model: now });
  }, [sent, tabId]);
  useEffect(() => () => views.send({ type: 'layer', tabId: null, model: null }), []);

  // What the person does in it is kept here, as every choice of the window's is.
  useEffect(
    () =>
      views.onLayerAct((act) => {
        if (act.type === 'fold') void setSetting('workspace.computerLayerFolded', act.folded);
        else void setSetting('workspace.computerLayerSide', act.side);
      }),
    [],
  );
  return null;
});

/** A message sent from the field under the page: its answer is to be seen, so the layer opens. */
export function openLayer(): void {
  void setSetting('workspace.computerLayerFolded', false);
}
