import { useEffect, useRef, useState } from 'react';
import type { ThreadWorkspace } from '../../../shared/code';
import type { QueuedMessage } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { WorkingIndicator } from '../motif/indicator/WorkingIndicator';
import { StatusLine } from '../thread';
import { report } from './actions';
import { useStartLines } from './PrepSteps';
import { waitingMessages } from './prep';
import { codeStrings } from './strings';

/** Lines of setup output kept on screen. */
const OUTPUT_LINES = 200;

function failureText(s: (typeof codeStrings)['en'], workspace: ThreadWorkspace): string {
  const failure = workspace.failure;
  if (failure === null) return '';
  switch (failure.code) {
    case 'code.interrupted':
      return s.prepInterrupted;
    case 'code.cancelled':
      return s.prepCancelled;
    case 'code.folder_missing':
      return s.prepFolderMissing;
    case 'git.branch_not_found':
      return s.prepBaseMissing;
    case 'git.no_commit':
      return s.prepNoCommit;
    case 'git.busy':
      return s.prepBusy;
    case 'git.no_remote':
      return s.prepNoRemote;
    default:
      return s.prepFailed;
  }
}

/** The setup script's output for one worktree, followed while the line is on screen. */
function useSetupOutput(path: string | null, following: boolean): string {
  const [text, setText] = useState('');
  const owner = useRef<string | null>(null);
  if (owner.current !== path) {
    owner.current = path;
    if (text !== '') setText('');
  }
  useEffect(() => {
    if (path === null || !following) return;
    const folder = path.toLowerCase();
    return host.on('git.setupOutput', (chunk) => {
      if (chunk.path.toLowerCase() !== folder) return;
      setText((before) => (before + chunk.text).split('\n').slice(-OUTPUT_LINES).join('\n'));
    });
  }, [path, following]);
  return text;
}

export interface PrepStatusProps {
  readonly workspace: ThreadWorkspace;
  /**
   * Stop is on screen once: the pill's own button stops the preparation while the
   * field is empty, so the word stands here only while that button sends a message.
   */
  readonly stop: boolean;
  /** Takes up a message that waits, in the box under the line. */
  readonly onEditQueued?: (message: QueuedMessage) => void;
}

/**
 * The line above the composer while a thread's copy of the project is being
 * made: the step under way and its seconds (the steps themselves are listed
 * under the message), the messages written meanwhile, which wait their turn,
 * and what to do when the copy could not be made: try again, or start in the
 * project folder.
 */
export function PrepStatus({ workspace, stop: showStop, onEditQueued }: PrepStatusProps) {
  const s = useStrings(codeStrings);
  const [shown, setShown] = useState(false);
  const start = useStartLines(workspace.threadId);
  const waiting = waitingMessages(workspace);
  const running = start.lines.at(-1);
  const setup = workspace.state === 'preparing' && workspace.step === 'setup';
  const output = useSetupOutput(workspace.folder, setup);
  const threadId = workspace.threadId;
  const resolve = (choice: 'root' | 'worktree'): void => {
    host.call('code.resolveWorkspace', { threadId, workspace: choice }).catch(report);
  };
  const stop = (startNow: boolean): void => {
    host.call('code.stopPreparation', { threadId, startNow }).catch(report);
  };

  if (workspace.state === 'failed') {
    // A thread that works in the project's own folder has no worktree to try again.
    const canRetry =
      workspace.repository &&
      (workspace.kind === 'worktree' || workspace.failure?.code !== 'code.folder_missing');
    return (
      <div className="code-prep" data-tone="bad" role="status">
        <Icon name="triangle-alert" size={14} />
        <span className="code-prep-text">{failureText(s, workspace)}</span>
        {workspace.projectId !== null && (
          <span className="code-prep-actions">
            {canRetry && (
              <button
                type="button"
                className="code-prep-action"
                onClick={() => resolve('worktree')}
              >
                {s.tryAgain}
              </button>
            )}
            <button type="button" className="code-prep-action" onClick={() => resolve('root')}>
              {s.startInFolder}
            </button>
          </span>
        )}
      </div>
    );
  }

  const remove = (id: string): void => {
    host.call('code.editLater', { threadId, id, text: null }).catch(report);
  };
  const edit = onEditQueued === undefined ? {} : { onEditQueued };
  if (!setup) {
    return (
      <StatusLine
        state="running"
        since={running?.since ?? workspace.activeAt}
        activity={running === undefined ? s.stepWorktree : start.words(running.step)}
        queued={waiting}
        {...(showStop ? { onStop: () => stop(false) } : {})}
        {...edit}
        onRemoveQueued={remove}
      />
    );
  }

  return (
    <div className="code-prep-box">
      {waiting.length > 0 && (
        <StatusLine state="idle" queued={waiting} {...edit} onRemoveQueued={remove} />
      )}
      <div className="code-prep" role="status">
        <WorkingIndicator size={14} />
        <span className="code-prep-text">{s.runningSetup}</span>
        <span className="code-prep-actions">
          {output !== '' && (
            <button
              type="button"
              className="code-prep-action"
              aria-expanded={shown}
              onClick={() => setShown((now) => !now)}
            >
              {s.output}
            </button>
          )}
          <button type="button" className="code-prep-action" onClick={() => stop(true)}>
            {s.startNow}
          </button>
          {showStop && (
            <button type="button" className="code-prep-action" onClick={() => stop(false)}>
              {s.stop}
            </button>
          )}
        </span>
      </div>
      {shown && output !== '' && <pre className="code-prep-output">{output}</pre>}
    </div>
  );
}
