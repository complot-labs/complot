/** The small dialogs an agent's menu opens: rename, export, delete. Mounted once. */
import { type FormEvent, useState } from 'react';
import type { Agent } from '../../../shared/agents';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { Dialog } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { RadioGroup } from '../../ui/RadioGroup';
import { exportAgent, fail, updateAgent } from './actions';
import { roomsLostWith } from './rooms/lost';
import { agentsStrings } from './strings';
import { useTeam } from './team';

type Kind = 'rename' | 'export' | 'delete';

interface Asked {
  readonly kind: Kind;
  readonly agent: Agent;
  /** Grows with each opening, so a dialog always starts from a fresh form. */
  readonly round: number;
}

const asked = createStore<{ readonly open: boolean; readonly last: Asked | null }>({
  open: false,
  last: null,
});

export function openAgentDialog(kind: Kind, agent: Agent): void {
  asked.set((before) => ({
    open: true,
    last: { kind, agent, round: (before.last?.round ?? 0) + 1 },
  }));
}

function close(): void {
  asked.set((before) => ({ ...before, open: false }));
}

function RenameForm({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const [name, setName] = useState(agent.name);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = name.trim();
    if (given !== '' && given !== agent.name) void updateAgent(agent.id, { name: given });
    close();
  };
  return (
    <form className="ag-form" onSubmit={submit}>
      <Input
        size={32}
        value={name}
        maxLength={60}
        autoFocus
        aria-label={s.fieldName}
        onChange={(event) => setName(event.currentTarget.value)}
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={36} onClick={close}>
          {s.cancel}
        </Button>
        <Button type="submit" variant="primary" size={36}>
          {s.renameSave}
        </Button>
      </div>
    </form>
  );
}

function ExportForm({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const [memories, setMemories] = useState(true);
  const [routines, setRoutines] = useState(true);
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    void exportAgent(agent, { memories, routines, files }).then(close);
  };
  return (
    <form className="ag-form" onSubmit={submit}>
      <div className="ag-checks">
        <Checkbox checked={memories} onCheckedChange={setMemories}>
          {s.exportMemories}
        </Checkbox>
        <Checkbox checked={routines} onCheckedChange={setRoutines}>
          {s.exportRoutines}
        </Checkbox>
        <Checkbox checked={files} onCheckedChange={setFiles}>
          {s.exportFiles}
        </Checkbox>
      </div>
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={36} onClick={close}>
          {s.cancel}
        </Button>
        <Button type="submit" variant="primary" size={36} loading={busy} data-action="export">
          {s.exportSave}
        </Button>
      </div>
    </form>
  );
}

function DeleteForm({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const [workspace, setWorkspace] = useState<'keep' | 'trash'>('keep');
  const [clearBrowser, setClearBrowser] = useState(false);
  const [busy, setBusy] = useState(false);
  const lost = roomsLostWith(useTeam().rooms, agent.id);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    host
      .call('agents.remove', { id: agent.id, workspace, clearBrowser })
      .then(close, (error: unknown) => {
        setBusy(false);
        fail(error);
      });
  };
  return (
    <form className="ag-form" onSubmit={submit}>
      {lost.length > 0 && (
        <p className="ag-form-reason" data-field="rooms-lost">
          {s.deleteRooms(lost.map((room) => room.name).join(', '), lost.length)}
        </p>
      )}
      <RadioGroup
        label={s.deleteWorkspace}
        value={workspace}
        onValueChange={setWorkspace}
        options={[
          { value: 'keep', label: s.deleteKeep },
          { value: 'trash', label: s.deleteTrash },
        ]}
      />
      <Checkbox checked={clearBrowser} onCheckedChange={setClearBrowser}>
        {s.deleteBrowser}
      </Checkbox>
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={36} autoFocus onClick={close}>
          {s.cancel}
        </Button>
        <Button type="submit" variant="danger" fill size={36} loading={busy} data-action="delete">
          {s.deleteConfirm}
        </Button>
      </div>
    </form>
  );
}

export function AgentDialogs() {
  const s = useStrings(agentsStrings);
  const { open, last } = useStore(asked);
  if (last === null) return null;
  const { kind, agent, round } = last;
  const title =
    kind === 'rename'
      ? s.renameTitle(agent.name)
      : kind === 'export'
        ? s.exportTitle(agent.name)
        : s.deleteTitle(agent.name);
  const description =
    kind === 'export' ? s.exportBody : kind === 'delete' ? s.deleteBody : undefined;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={title}
      {...(description === undefined ? {} : { description })}
      size="sm"
    >
      {kind === 'rename' && <RenameForm key={round} agent={agent} />}
      {kind === 'export' && <ExportForm key={round} agent={agent} />}
      {kind === 'delete' && <DeleteForm key={round} agent={agent} />}
    </Dialog>
  );
}
