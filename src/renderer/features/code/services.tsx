/**
 * Where the Code section meets the app's services: the plan-limit choices on a
 * thread's limit notice, "Ask again" on a tool's setup left for later, the usage ring at the sidebar's foot, and opening a
 * thread or a project when a notification or the palette asks for it.
 */
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Item } from '../../../shared/sessions';
import { useLimitActions } from '../limits';
import { registerOpener } from '../notify';
import { Timeline } from '../thread';
import { UsageIndicator } from '../usage';
import { openNew, openThread } from './actions';
import { useSetupAgain } from './useSetupAgain';

/**
 * The thread, with the choices a plan limit offers and "Ask again" on a setup left for later.
 * What the section passes itself wins.
 */
export function CodeTimeline(props: ComponentProps<typeof Timeline>) {
  const { noticeChoices: limitChoices } = useLimitActions(props.threadId);
  const setup = useSetupAgain(props.threadId, props.items);
  const latest = useRef({ limitChoices, setup: setup.choices });
  latest.current = { limitChoices, setup: setup.choices };
  const noticeChoices = useCallback(
    (item: Extract<Item, { kind: 'notice' }>) => [
      ...(latest.current.limitChoices?.(item) ?? []),
      ...latest.current.setup(item),
    ],
    [],
  );
  // Rows draw their choices once, and again when `noticeChoices` appears: when what is offered
  // changes, it steps out for one render, before anything is painted.
  const offered = `${limitChoices === undefined ? '' : 'limits'}|${setup.offer ?? ''}`;
  const [drawn, setDrawn] = useState(offered);
  useLayoutEffect(() => setDrawn(offered), [offered]);
  const present = drawn === offered && offered !== '|';
  return <Timeline {...(present ? { noticeChoices } : {})} {...props} />;
}

/** The most constrained plan window of the tools in use; nothing while no tool reports one. */
export function CodeFoot() {
  return <UsageIndicator />;
}

/** Registered from the section and not when this file loads: the notifications feature and this one import each other. */
export function useCodeOpeners(): void {
  useEffect(() => {
    const undo = [
      registerOpener('thread', ({ threadId }) => openThread(threadId)),
      registerOpener('project', ({ projectId }) => openNew(projectId)),
      registerOpener('newThread', ({ projectId }) => openNew(projectId ?? undefined)),
    ];
    return () => {
      for (const take of undo) take();
    };
  }, []);
}
