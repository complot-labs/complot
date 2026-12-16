/** A room is made or changed in one small form: its name, its members, and who answers by default. */
import { type FormEvent, useId, useState } from 'react';
import type { Agent, Room } from '../../../../shared/agents';
import { ROOM_MEMBERS } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { Dialog } from '../../../ui/Dialog';
import { Input } from '../../../ui/Input';
import { Select } from '../../../ui/Select';
import { AgentFace } from '../AgentFace';
import { chiefStrings } from '../chief/strings';
import { selectRoom, useAgents } from '../store';

interface Asked {
  /** The room to change; `null` makes a new one. */
  readonly room: Room | null;
  readonly round: number;
}

const asked = createStore<{ readonly open: boolean; readonly last: Asked | null }>({
  open: false,
  last: null,
});

export function openRoomDialog(room: Room | null = null): void {
  asked.set((before) => ({ open: true, last: { room, round: (before.last?.round ?? 0) + 1 } }));
}

function close(): void {
  asked.set((before) => ({ ...before, open: false }));
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function RoomForm({
  room,
  agents,
}: {
  readonly room: Room | null;
  readonly agents: readonly Agent[];
}) {
  const s = useStrings(chiefStrings);
  const ids = useId();
  const [name, setName] = useState(room?.name ?? s.roomDefaultName);
  const [picked, setPicked] = useState<readonly string[]>(
    () => room?.memberIds ?? agents.slice(0, 3).map((agent) => agent.id),
  );
  const [hostId, setHostId] = useState<string | null>(room?.hostId ?? null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const chief = agents.find((agent) => agent.primary && picked.includes(agent.id)) ?? null;
  const members = agents.filter((agent) => picked.includes(agent.id));
  const host_ = chief ?? members.find((agent) => agent.id === hostId) ?? members[0] ?? null;
  const fits = picked.length >= ROOM_MEMBERS.min && picked.length <= ROOM_MEMBERS.max;

  const toggle = (id: string, on: boolean): void => {
    // In the order of the roster, whatever the order of the ticks.
    const next = new Set(on ? [...picked, id] : picked.filter((entry) => entry !== id));
    setPicked(agents.filter((agent) => next.has(agent.id)).map((agent) => agent.id));
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy || !fits) return;
    const given = name.trim() === '' ? s.roomDefaultName : name.trim();
    setBusy(true);
    setProblem(null);
    const saved =
      room === null
        ? host.call('agents.createRoom', {
            name: given,
            memberIds: picked,
            hostId: host_?.id ?? null,
          })
        : host.call('agents.updateRoom', {
            id: room.id,
            patch: { name: given, memberIds: picked, hostId: host_?.id ?? null },
          });
    saved.then(
      (made) => {
        selectRoom(made.id);
        close();
      },
      (error: unknown) => {
        setBusy(false);
        setProblem(messageOf(error));
      },
    );
  };

  return (
    <form className="ag-form" data-form="room" onSubmit={submit} noValidate>
      <label className="ag-field" htmlFor={`${ids}name`}>
        <span>{s.roomName}</span>
        <Input
          id={`${ids}name`}
          size={32}
          value={name}
          maxLength={60}
          autoFocus
          onChange={(event) => setName(event.currentTarget.value)}
          onFocus={(event) => event.currentTarget.select()}
        />
      </label>
      <div className="ag-field">
        <span>
          {s.roomMembers} <span className="rm-rule">{s.roomMembersRule}</span>
        </span>
        <ul className="rm-members">
          {agents.map((agent) => {
            const on = picked.includes(agent.id);
            return (
              <li key={agent.id}>
                <Checkbox
                  checked={on}
                  disabled={!on && picked.length >= ROOM_MEMBERS.max}
                  onCheckedChange={(next) => toggle(agent.id, next)}
                  className="rm-member"
                >
                  <AgentFace agent={agent} size={20} still hint={false} />
                  <span className="rm-member-name">{agent.name}</span>
                  {agent.role !== '' && <span className="rm-member-role">{agent.role}</span>}
                </Checkbox>
              </li>
            );
          })}
        </ul>
      </div>
      {/* The chief of staff hosts every room it is in: one quiet line, no field without a control. */}
      {fits && chief !== null && (
        <p className="ag-form-reason" data-note="host">
          {s.roomHostChief(chief.name)}
        </p>
      )}
      {fits && chief === null && (
        <div className="ag-field">
          <span id={`${ids}host`}>{s.roomHost}</span>
          <Select
            size={32}
            labelledBy={`${ids}host`}
            value={host_?.id ?? null}
            onValueChange={setHostId}
            options={members.map((agent) => ({ value: agent.id, label: agent.name }))}
          />
        </div>
      )}
      {problem !== null && (
        <p className="ag-form-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={36} onClick={close}>
          {s.cancel}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size={36}
          loading={busy}
          disabled={!fits}
          data-action="save-room"
        >
          {room === null ? s.createRoom : s.saveRoom}
        </Button>
      </div>
    </form>
  );
}

/** Mounted once: the form of the last opening stays while the dialog fades out. */
export function RoomDialog() {
  const s = useStrings(chiefStrings);
  const { open, last } = useStore(asked);
  const { agents } = useAgents();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={last?.room == null ? s.newRoom : s.editRoomTitle}
      size="sm"
    >
      {last !== null && <RoomForm key={last.round} room={last.room} agents={agents} />}
    </Dialog>
  );
}
