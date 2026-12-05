/**
 * Where the Code section meets the app's services: the plan-limit choices on a
 * thread's limit notice, the usage ring at the sidebar's foot, and opening a
 * thread or a project when a notification or the palette asks for it.
 */
import { type ComponentProps, useEffect } from 'react';
import { useLimitActions } from '../limits';
import { registerOpener } from '../notify';
import { Timeline } from '../thread';
import { UsageIndicator } from '../usage';
import { openNew, openThread } from './actions';

/** The thread, with the choices a plan limit offers. What the section passes itself wins. */
export function CodeTimeline(props: ComponentProps<typeof Timeline>) {
  const { noticeChoices } = useLimitActions(props.threadId);
  return <Timeline {...(noticeChoices === undefined ? {} : { noticeChoices })} {...props} />;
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
