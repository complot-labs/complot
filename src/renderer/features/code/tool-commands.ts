import { useEffect, useState } from 'react';
import type { ToolCommand } from '../../../shared/sessions';
import { host } from '../../lib/host';
import type { ComposerCommand } from '../composer';

const NONE: readonly ToolCommand[] = [];

/**
 * The thread's tool's own commands, as the host keeps them: what the thread's
 * session reported, else the last list that tool reported (a thread not
 * started yet), else none. Read again only when a session of that tool
 * reports a list: nothing is polled.
 */
export function useToolCommands(
  providerId: string | null,
  threadId: string | null,
): readonly ToolCommand[] {
  const key = `${providerId ?? ''}\n${threadId ?? ''}`;
  const [read, setRead] = useState<{ key: string; list: readonly ToolCommand[] }>({
    key,
    list: NONE,
  });
  useEffect(() => {
    if (providerId === null) return;
    let live = true;
    const ask = (): void => {
      host.call('sessions.commands', { providerId, threadId }).then(
        (list) => {
          if (live) setRead({ key: `${providerId}\n${threadId ?? ''}`, list });
        },
        () => undefined,
      );
    };
    ask();
    const off = host.on('sessions.commandsChanged', (event) => {
      if (event.providerId === providerId) ask();
    });
    return () => {
      live = false;
      off();
    };
  }, [providerId, threadId]);
  return read.key === key ? read.list : NONE;
}

/** The composer's rows for them: `/name`, sent as text, the tool's description on hover. */
export function toolCommandRows(commands: readonly ToolCommand[]): ComposerCommand[] {
  return commands.map((command) => ({
    id: `tool:${command.name}`,
    name: command.name,
    source: 'tool',
    ...(command.description === null ? {} : { description: command.description }),
  }));
}
