/**
 * What a Code thread's agent does with the side panel's pages, as the person sees it.
 *
 * `SidePointer`: the agent's pointer over the page while it works on it, drawn by main in a
 * view of its own stacked on the page (`src/main/browser/layer.ts`, the same layer as over an
 * agent's page in Agents, with no conversation). That view takes the person's pointer too, so
 * it is there only while the agent works on the page and a few seconds after (`BrowserTab.agent`);
 * then the page is the person's again.
 *
 * `LookReason`: one line saying why the thread's tool does not look at these pages, when it
 * cannot (`ProviderStatus.missing.look`, or no tool servers at all).
 */
import { useEffect, useRef, useState } from 'react';
import type { TabAgent } from '../../../../shared/browser';
import type { LayerModel } from '../../../../shared/layer';
import type { ProviderStatus } from '../../../../shared/sessions';
import { useSetting } from '../../../lib/settings';
import { views } from '../../browser/views';
import { useCodeData } from '../../code/state';

/** The pointer's colour: the app's accent, since a Code thread's agent has no colour of its own. */
const POINTER_COLOR = 'accent';

/** The layer draws no conversation here: it has no words to show. */
const NO_WORDS: LayerModel['words'] = {
  fold: '',
  unfold: '',
  toStart: '',
  toEnd: '',
  showAll: '',
  showLess: '',
  unread: '',
  conversation: '',
};

function readLook(): LayerModel['look'] {
  const root = document.documentElement;
  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(root.dataset)) {
    if (value !== undefined) data[key] = value;
  }
  return { data, style: root.style.cssText };
}

/** The window's appearance, read when the pointer comes: the layer's document takes the same. */
function useLook(active: boolean): LayerModel['look'] | null {
  const [look, setLook] = useState<LayerModel['look'] | null>(null);
  useEffect(() => {
    if (!active) return;
    setLook(readLook());
    const observer = new MutationObserver(() => setLook(readLook()));
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, [active]);
  return active ? look : null;
}

/** The thread's coding tool, as the app knows it. */
export function useThreadTool(threadId: string): ProviderStatus | null {
  const data = useCodeData();
  const providerId = data.threads.get(threadId)?.providerId;
  return data.providers.find((provider) => provider.id === providerId) ?? null;
}

export function SidePointer({
  tabId,
  threadId,
  agent,
  covered,
}: {
  readonly tabId: string;
  readonly threadId: string;
  /** Who works on the page now (or did a moment ago); `null` when nobody does. */
  readonly agent: TabAgent | null;
  /** Something of the app lies over the page: its still image is shown, not the page. */
  readonly covered: boolean;
}) {
  const tool = useThreadTool(threadId);
  // Only this thread's own agent: the person's page is never another's to point at.
  const working = agent !== null && agent.sessionKey === `thread:${threadId}` && !covered;
  const look = useLook(working);
  const model: LayerModel | null =
    working && look !== null
      ? {
          watching: true,
          pointer: agent.action !== null,
          panel: false,
          folded: false,
          side: 'end',
          name: tool?.name ?? '',
          color: POINTER_COLOR,
          state: null,
          unread: 0,
          messages: [],
          words: NO_WORDS,
          look,
        }
      : null;

  const latest = useRef(model);
  latest.current = model;
  const sent = model === null ? '' : JSON.stringify(model);
  useEffect(() => {
    views.send({ type: 'sideLayer', tabId, model: sent === '' ? null : latest.current });
  }, [sent, tabId]);
  useEffect(() => () => views.send({ type: 'sideLayer', tabId, model: null }), [tabId]);
  return null;
}

export function LookReason({ threadId }: { readonly threadId: string }) {
  const on = useSetting('browser.codeLook');
  const tool = useThreadTool(threadId);
  if (!on || tool === null || tool.state !== 'ready') return null;
  const reason =
    tool.missing.look ?? (tool.capabilities.includes('tools') ? null : tool.missing.tools) ?? null;
  if (reason === null || reason === undefined) return null;
  return <p className="db-look-note">{reason}</p>;
}
