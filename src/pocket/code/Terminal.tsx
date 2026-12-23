import { lazy, Suspense, useEffect, useState } from 'react';
import { useCodeData } from '../../renderer/features/code/state';
import { putTerminal, showTerminal, useDeskData } from '../../renderer/features/desk/state';
import { useStrings } from '../../renderer/lib/i18n';
import { useWindowVisibility } from '../../renderer/lib/visibility';
import { Icon } from '../../renderer/ui/Icon';
import type { DeskTerminal } from '../../shared/desk';
import { host } from '../host';
import { Head, keepField, Wide } from '../parts/bits';
import { sayWhy } from '../parts/toast';
import { readAgain } from '../road/fresh';
import { useOpen } from '../road/watch';
import { pocketStrings } from '../strings';

/** Read apart: the library that draws a terminal is a good part of the page, and most openings need none. */
const TerminalView = lazy(() => import('./TerminalView').catch(readAgain));

/** How the last one was read is how the next one opens. */
let readsLarge = false;

/** One terminal of the computer, whole width. */
export function TerminalScreen({ id }: { readonly id: string }) {
  const terminal = useDeskData().terminals.get(id);
  return terminal === undefined ? null : <Open terminal={terminal} />;
}

function Open({ terminal }: { readonly terminal: DeskTerminal }) {
  const s = useStrings(pocketStrings);
  const { tools, ended } = useDeskData();
  const { projects } = useCodeData();
  const [waking, setWaking] = useState(false);
  const [large, setLarge] = useState(readsLarge);
  const [small, setSmall] = useState(false);
  const { id, tool } = terminal;
  const name = tools.find((one) => one.id === tool)?.name ?? null;
  const project = projects.find((one) => one.id === terminal.projectId)?.name ?? null;
  const asleep = terminal.terminalId === null;
  // Its program ended while it was looked at: what it left on its screen stays to be read.
  const last = asleep ? (ended.get(id) ?? null) : null;
  const session = terminal.terminalId ?? last;
  useOpen('terminal', terminal.terminalId, 0);

  const visible = useWindowVisibility() === 'visible';
  useEffect(() => {
    if (!visible || !terminal.unread) return;
    showTerminal(id, { unread: false });
    host.call('desk.seen', { id }).catch(() => undefined);
  }, [visible, terminal.unread, id]);

  const wake = (): void => {
    setWaking(true);
    host
      .call('desk.wake', { id }, { timeoutMs: 60_000 })
      .then(putTerminal)
      .catch(sayWhy)
      .finally(() => setWaking(false));
  };

  return (
    <>
      <Head
        title={terminal.title}
        under={[project, name].filter((one) => one !== null).join(' · ')}
      >
        {small && session !== null && (
          <button
            type="button"
            className="pk-head-act"
            aria-label={large ? s.fitWidth : s.readLarge}
            aria-pressed={large}
            onPointerDown={keepField}
            onClick={() => {
              readsLarge = !large;
              setLarge(readsLarge);
            }}
          >
            <Icon name={large ? 'zoom-out' : 'zoom-in'} size={20} />
          </button>
        )}
      </Head>
      {session !== null && (
        <Suspense fallback={<div className="pk-term" />}>
          <TerminalView
            key={session}
            sessionId={session}
            asks={terminal.state === 'needs'}
            shell={tool === null}
            name={name ?? terminal.title}
            over={last !== null}
            large={large}
            onSmall={setSmall}
          />
        </Suspense>
      )}
      {asleep && (
        <div className={session === null ? 'pk-asleep' : 'pk-foot pk-act'}>
          {session === null && (
            <>
              <Icon name="moon" size={24} />
              <p>{s.asleep}</p>
            </>
          )}
          <Wide main busy={waking} onPress={wake}>
            {terminal.resumes ? s.resume : s.start}
          </Wide>
        </div>
      )}
    </>
  );
}
