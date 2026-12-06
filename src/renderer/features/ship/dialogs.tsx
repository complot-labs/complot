import { useEffect, useRef, useState } from 'react';
import type { DefaultBranchChoice } from '../../../shared/ship';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { getSetting } from '../../lib/settings';
import { Button, Checkbox, Dialog, Icon, Input } from '../../ui';
import { shipStrings } from './strings';

export interface DefaultBranchDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The default branch the work would land on. */
  readonly branch: string;
  /** The answer, and whether to keep it for this project. */
  readonly onChoose: (choice: DefaultBranchChoice, remember: boolean) => void;
}

/**
 * Asked once before work is committed on the default branch: make a branch
 * first (what the button does by default), or commit to it.
 */
export function DefaultBranchDialog({
  open,
  onOpenChange,
  branch,
  onChoose,
}: DefaultBranchDialogProps) {
  const s = useStrings(shipStrings);
  const [remember, setRemember] = useState(true);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) setRemember(true);
  }, [open]);
  const choose = (choice: DefaultBranchChoice): void => {
    onOpenChange(false);
    onChoose(choice, remember);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={s.toDefaultTitle(branch)}
      description={s.toDefaultBody(branch)}
      // Three actions, one named after the branch: they keep one row at this width.
      size="md"
      initialFocus={primary}
      actions={
        <>
          <Button variant="quiet" onClick={() => onOpenChange(false)}>
            {s.cancel}
          </Button>
          <Button variant="outline" data-ship="default-direct" onClick={() => choose('direct')}>
            {s.commitTo(branch)}
          </Button>
          <Button
            ref={primary}
            variant="primary"
            icon="git-branch-plus"
            data-ship="default-branch"
            onClick={() => choose('branch')}
          >
            {s.newBranch}
          </Button>
        </>
      }
    >
      <Checkbox checked={remember} onCheckedChange={setRemember}>
        {s.rememberChoice}
      </Checkbox>
    </Dialog>
  );
}

export interface NewBranchDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly folder: string;
  /** Whether there are uncommitted changes that will follow to the new branch. */
  readonly carries: boolean;
  readonly onCreated?: (name: string) => void;
}

/** Makes a branch from where the folder is and switches to it. */
export function NewBranchDialog({
  open,
  onOpenChange,
  folder,
  carries,
  onCreated,
}: NewBranchDialogProps) {
  const s = useStrings(shipStrings);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(getSetting('git.branchPrefix'));
    setFailure(null);
    setBusy(false);
  }, [open]);

  const create = (): void => {
    const wanted = name.trim();
    if (wanted === '' || busy) return;
    setBusy(true);
    setFailure(null);
    host
      .call('git.createBranch', { folder, name: wanted, from: null, checkout: true })
      .then((branch) => {
        onOpenChange(false);
        onCreated?.(branch.name);
      })
      .catch((error: unknown) => {
        const code = (error as { code?: unknown } | null)?.code;
        setFailure(
          code === 'git.branch_exists'
            ? s.branchExists
            : code === 'git.invalid_argument'
              ? s.branchInvalid
              : error instanceof Error
                ? error.message
                : s.couldNot,
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={s.newBranchTitle}
      description={carries ? s.branchCarries : undefined}
      size="sm"
      initialFocus={field}
      actions={
        <>
          <Button variant="quiet" onClick={() => onOpenChange(false)}>
            {s.cancel}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={name.trim() === ''}
            data-ship="branch-create"
            onClick={create}
          >
            {s.createBranch}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <Input
          ref={field}
          size={32}
          icon="git-branch"
          aria-label={s.branchName}
          placeholder={s.branchNamePlaceholder}
          invalid={failure !== null}
          fieldClassName="ship-block"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setFailure(null);
          }}
        />
      </form>
      {failure !== null && (
        <p className="ship-badline" role="alert">
          <Icon name="circle-alert" size={14} />
          {failure}
        </p>
      )}
    </Dialog>
  );
}
