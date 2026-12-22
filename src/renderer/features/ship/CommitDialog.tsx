import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommitMessage, FileChange, ShipPlan } from '../../../shared/git';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button, Checkbox, Dialog, Icon, IconButton, MiddleTruncate, Textarea } from '../../ui';
import { statusGlyph } from './changes/glyphs';
import { withAction } from './labels';
import { shipStrings } from './strings';

export interface CommitDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly folder: string;
  /** The plan the dialog was opened on: it names the branch. */
  readonly plan: ShipPlan;
  /** The changed files, as git status lists them. */
  readonly files: readonly FileChange[];
  /**
   * Runs the commit. The dialog closes at once; progress and the end show in
   * the git action, where every other run shows them.
   */
  readonly onCommit: (
    plan: ShipPlan,
    options: {
      readonly newBranch: boolean;
      readonly commitMessage: CommitMessage;
      readonly paths: readonly string[] | null;
    },
  ) => void;
}

function split(text: string): CommitMessage {
  const [subject = '', ...rest] = text.trim().split('\n');
  return { subject: subject.trim(), body: rest.join('\n').trim() };
}

function join(message: CommitMessage): string {
  return message.body.trim() === '' ? message.subject : `${message.subject}\n\n${message.body}`;
}

/** How long a written message takes to arrive in the field, whatever its length. */
const REVEAL_MS = 320;

/**
 * Commit, with a say in it: which files go in, and the message, which is
 * written for the person and theirs to change. Enter commits.
 */
export function CommitDialog({
  open,
  onOpenChange,
  folder,
  plan,
  files,
  onCommit,
}: CommitDialogProps) {
  const s = useStrings(shipStrings);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [text, setText] = useState('');
  const [writing, setWriting] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const touched = useRef(false);
  const request = useRef(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const paths = useMemo(() => files.map((file) => file.path), [files]);
  const pathsRef = useRef(paths);
  pathsRef.current = paths;

  const write = (only: readonly string[] | null): void => {
    const id = ++request.current;
    setWriting(true);
    host
      .call(
        'git.draftTexts',
        { folder, purpose: 'commitMessage', paths: only },
        { timeoutMs: 60_000 },
      )
      .then((draft) => {
        if (id !== request.current || touched.current || draft.commitMessage === null) return;
        reveal(join(draft.commitMessage), id);
      })
      .catch(() => undefined)
      .finally(() => {
        if (id === request.current) setWriting(false);
      });
  };

  /** The message arrives the way it would if it were typed, fast. */
  const reveal = (full: string, id: number): void => {
    const reduce = document.documentElement.dataset.motion === 'reduce';
    if (reduce || full.length < 12) {
      setText(full);
      return;
    }
    const started = performance.now();
    setRevealing(true);
    const step = (): void => {
      if (id !== request.current || touched.current) {
        setRevealing(false);
        return;
      }
      const share = Math.min(1, (performance.now() - started) / REVEAL_MS);
      setText(full.slice(0, Math.max(1, Math.round(full.length * share))));
      if (share < 1) requestAnimationFrame(step);
      else setRevealing(false);
    };
    step();
  };

  // Opening starts over: every file in, and a message written for them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only opening resets the dialog
  useEffect(() => {
    if (!open) {
      request.current++;
      return;
    }
    touched.current = false;
    setChosen(new Set(pathsRef.current));
    setText('');
    write(null);
  }, [open]);

  // A file that stopped being changed while the dialog is open leaves the list.
  useEffect(() => {
    setChosen((current) => {
      const next = new Set([...current].filter((path) => paths.includes(path)));
      return next.size === current.size ? current : next;
    });
  }, [paths]);

  const count = chosen.size;
  const all = count === paths.length;
  const message = split(text);
  const ready = count > 0 && message.subject !== '';
  const { branch, onDefault } = plan.facts;

  const commit = (newBranch: boolean): void => {
    if (!ready) return;
    onOpenChange(false);
    onCommit(withAction(plan, 'commit', newBranch), {
      newBranch,
      commitMessage: message,
      paths: all ? null : paths.filter((path) => chosen.has(path)),
    });
  };

  const toggle = (path: string, checked: boolean): void => {
    setChosen((current) => {
      const next = new Set(current);
      if (checked) next.add(path);
      else next.delete(path);
      return next;
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={s.commitTitle}
      size="md"
      initialFocus={field}
      actions={
        <>
          <Button variant="quiet" onClick={() => onOpenChange(false)}>
            {s.cancel}
          </Button>
          <Button
            variant="outline"
            disabled={!ready}
            data-ship="commit-new-branch"
            onClick={() => commit(true)}
          >
            {s.commitOnNewBranch}
          </Button>
          <Button
            variant="primary"
            disabled={!ready}
            data-ship="commit-confirm"
            onClick={() => commit(false)}
          >
            {s.commit}
          </Button>
        </>
      }
    >
      <div className="ship-commit">
        {branch !== null && (
          <p className="ship-commit-branch" data-default={onDefault ? '' : undefined}>
            <Icon name={onDefault ? 'triangle-alert' : 'git-branch'} size={14} />
            <span>{onDefault ? s.onDefaultBranch(branch) : s.onBranch(branch)}</span>
          </p>
        )}
        {plan.facts.brought === true && (
          <p className="ship-commit-branch" data-ship="commit-brought">
            <Icon name="folder" size={14} />
            <span>{s.commitBrought}</span>
          </p>
        )}

        <div className="ship-commit-message" data-writing={writing || revealing ? '' : undefined}>
          <div className="ship-commit-label">
            <label htmlFor="ship-commit-text">{s.message}</label>
            {writing && <span className="ship-writing">{s.writingMessage}</span>}
            <IconButton
              label={s.regenerate}
              icon="refresh"
              size={24}
              disabled={writing || count === 0}
              tooltipSide="top"
              onClick={() => {
                touched.current = false;
                write(all ? null : paths.filter((path) => chosen.has(path)));
              }}
            />
          </div>
          <Textarea
            id="ship-commit-text"
            ref={field}
            className="ship-commit-text"
            maxHeight="30vh"
            placeholder={writing ? '' : s.messagePlaceholder}
            value={text}
            onChange={(event) => {
              touched.current = true;
              setText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              commit(false);
            }}
          />
        </div>

        <div className="ship-commit-files">
          <div className="ship-commit-label">
            <Checkbox
              checked={all}
              indeterminate={count > 0 && !all}
              onCheckedChange={(checked) => setChosen(new Set(checked ? paths : []))}
            >
              {s.allFiles}
            </Checkbox>
            <span className="ship-count">{s.filesToCommit(count, paths.length)}</span>
          </div>
          <ul className="ship-commit-list">
            {files.map((file) => {
              const glyph = statusGlyph(file.unstaged ?? file.staged ?? 'modified');
              return (
                <li key={file.path}>
                  <Checkbox
                    checked={chosen.has(file.path)}
                    onCheckedChange={(checked) => toggle(file.path, checked)}
                    className="ship-commit-file"
                  >
                    <span className="ship-glyph" data-kind={glyph.kind} aria-hidden>
                      {glyph.letter}
                    </span>
                    <MiddleTruncate text={file.path} keep={24} />
                  </Checkbox>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </Dialog>
  );
}
