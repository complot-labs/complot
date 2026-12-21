import { useEffect, useRef, useState } from 'react';
import type { PreviewServerStatus } from '../../../../shared/preview';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { toast } from '../../../ui/Toast';
import { Tooltip } from '../../../ui/Tooltip';
import { openTab, showTab } from '../../dock/actions';
import type { DockTabProps } from '../../dock/kinds';
import { giveIntent } from '../../dock/store';
import { useInstallOffer } from '../install';
import { codeStrings } from '../strings';
import { panel } from '../workbench';
import { noteTarget } from './store';
import { previewStrings } from './strings';
import { readPreviewTab } from './tab-state';
import './preview.css';

/** How soon the server is asked again, by what it said last: a start is followed closely. */
const POLL_MS: Readonly<Record<PreviewServerStatus['state'], number>> = {
  running: 4000,
  starting: 1500,
  stopped: 4000,
};

/**
 * The preview's page tab while its web project has no server: one press runs
 * the project's own script in a terminal tab the person sees and can stop,
 * and the page shows here once the server answers. Nothing starts without the
 * press. Only while it is in front, and the window is shown, is the server asked.
 */
export default function PreviewStart({ tab, context, remember }: DockTabProps) {
  const s = useStrings(previewStrings);
  const c = useStrings(codeStrings);
  const { start, sessionId } = readPreviewTab(tab.state);
  const shown = useWindowVisibility() !== 'hidden';
  const threadId = context.threadId;
  const [status, setStatus] = useState<PreviewServerStatus | null>(null);
  /** From the press until the host has looked at the terminal it started. */
  const [pressed, setPressed] = useState(false);
  const [nudge, setNudge] = useState(0);
  const remembered = useRef(remember);
  remembered.current = remember;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `nudge` asks again at once
  useEffect(() => {
    if (!shown || sessionId === null) return;
    let live = true;
    let timer = 0;
    let lastError = '';
    const poll = async (): Promise<void> => {
      let wait = POLL_MS.stopped;
      try {
        const next = await host.call('preview.status', { threadId, sessionId });
        if (!live) return;
        setPressed(false);
        if (next.state === 'running' && next.url !== null) {
          // The server answers: the tab becomes its page, and loads it.
          if (start !== null) {
            noteTarget(
              threadId,
              { kind: 'server', url: next.url, root: start.root, refreshes: false },
              null,
            );
          }
          remembered.current({ url: next.url, title: undefined, previewStart: undefined });
          // It loads by itself, seconds after the press: what the person types meanwhile stays put.
          giveIntent(threadId, tab.id, 'show');
          return;
        }
        setStatus((previous) =>
          previous !== null && JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
        );
        wait = POLL_MS[next.state];
      } catch (error) {
        if (!live) return;
        const said = String(error);
        if (said !== lastError) reportError('error', error);
        lastError = said;
      }
      timer = window.setTimeout(() => void poll(), wait);
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [shown, sessionId, threadId, tab.id, nudge]);

  const begin = async (): Promise<void> => {
    if (start === null) return;
    try {
      setPressed(true);
      const info = await host.call('terminal.runScript', {
        root: start.root,
        name: start.script,
        owner: threadId,
      });
      remember({ previewSession: info.id });
      openTab(context, 'terminal', { sessions: [info.id] }, { intent: null });
      // The preview stays in front while the server starts; its terminal is one press away.
      showTab(context, tab.id, null);
      setNudge((n) => n + 1);
    } catch (error) {
      setPressed(false);
      reportError('error', error);
      toast({ text: s.startFailed, tone: 'error' });
    }
  };

  const starting = pressed || status?.state === 'starting';
  // A copy without its packages cannot start the server: the offer stands where Start would.
  const offer = useInstallOffer({
    root: start?.root ?? null,
    context,
    on: shown && !starting,
    onInstalled: () => void begin(),
  });
  if (start === null) return null;
  const words = pressed ? [] : (status?.words ?? []);
  const installing = !starting && offer.state === 'installing';
  const missing = !starting && !installing && offer.missing === true;
  return (
    <div className="pv-root">
      <div className="dock-bar">
        <span className="dock-bar-title" title={start.root}>
          {start.name}
        </span>
      </div>
      <EmptyState
        line={
          starting
            ? s.starting
            : installing
              ? c.installingPackages
              : missing
                ? offer.state === 'failed'
                  ? c.installFailed
                  : c.noPackages
                : s.notRunning
        }
        action={
          <div className="pv-state">
            {words.length > 0 && <pre className="pv-words">{words.join('\n')}</pre>}
            {starting ? (
              sessionId !== null && (
                <Button
                  variant="outline"
                  icon="terminal"
                  onClick={() => panel.open({ kind: 'terminal', sessionId })}
                >
                  {s.showTerminal}
                </Button>
              )
            ) : installing ? (
              offer.showTerminal !== null && (
                <Button variant="outline" icon="terminal" onClick={offer.showTerminal}>
                  {c.showInstall}
                </Button>
              )
            ) : missing ? (
              <Button variant="outline" icon="download" onClick={offer.install}>
                {c.installPackages}
              </Button>
            ) : (
              offer.missing === false && (
                <Tooltip label={start.command} side="top">
                  <Button variant="outline" icon="play" onClick={() => void begin()}>
                    {s.start}
                  </Button>
                </Tooltip>
              )
            )}
          </div>
        }
      />
    </div>
  );
}
