/**
 * The thread's agent on the Device tab's Android screen: the same pointer as over a side panel
 * page (accent, the tool's name, a ring on a press, in view 4 s after each act), drawn over the
 * screen by the tab, since the screen is a picture and not a page. It takes no input and never
 * the keyboard.
 */
import { useEffect, useState } from 'react';
import type { DeviceAgentPointer } from '../../../../shared/device';
import type { PointerState } from '../../../../shared/layer';
import { AgentPointer, restIn, useJustActed } from '../../../layer/Pointer';
import { host } from '../../../lib/host';
import { useThreadTool } from '../browser/Looking';

interface Acted {
  /** A share of the screen as shown; `null`: where it was. */
  readonly x: number | null;
  readonly y: number | null;
  readonly kind: DeviceAgentPointer['kind'];
  readonly n: number;
}

export function DevicePointer({
  dockTabId,
  threadId,
  width,
  height,
}: {
  readonly dockTabId: string;
  readonly threadId: string;
  /** The screen as drawn, in the page's pixels. */
  readonly width: number;
  readonly height: number;
}) {
  const tool = useThreadTool(threadId);
  const [acted, setActed] = useState<Acted | null>(null);
  useEffect(
    () =>
      host.on('device.agentPointer', (event: DeviceAgentPointer) => {
        // Only this thread's own agent, on this tab.
        if (event.dockTabId !== dockTabId || event.threadId !== threadId) return;
        setActed((before) => ({
          x: event.x ?? before?.x ?? null,
          y: event.y ?? before?.y ?? null,
          kind: event.kind,
          n: (before?.n ?? 0) + 1,
        }));
      }),
    [dockTabId, threadId],
  );
  const state: PointerState | null =
    acted === null
      ? null
      : {
          x: acted.x === null ? null : acted.x * width,
          y: acted.y === null ? null : acted.y * height,
          kind: acted.kind,
          field: null,
          n: acted.n,
          quiet: false,
        };
  const fresh = useJustActed(state);
  if (state === null) return null;
  return (
    <AgentPointer
      state={state}
      rest={restIn({ width, height })}
      shown={fresh}
      name={tool?.name ?? ''}
      color="accent"
    />
  );
}
