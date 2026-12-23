/** What an agent runs on: its tool and model, and its effort. The rest of it is set at the computer. */
import { useState } from 'react';
import { useControls } from '../../renderer/features/agents/controls';
import { forAgents } from '../../renderer/features/agents/model';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { Spinner } from '../../renderer/ui/Spinner';
import type { Agent } from '../../shared/agents';
import type { ControlOption, ProviderStatus, SessionControl } from '../../shared/sessions';
import { offered } from '../code/send';
import { host } from '../host';
import { keepField, Mark } from '../parts/bits';
import { Choices, Pick } from '../parts/Pick';
import { Sheet } from '../parts/Sheet';
import { sayWhy } from '../parts/toast';
import { pocketStrings } from '../strings';

type Values = Readonly<Record<string, string>>;

/** What was pressed, shown until the agent itself says it (`at`: how it was when it was pressed). */
interface Pressed {
  readonly at: number;
  readonly providerId: string;
  readonly controls: Values;
  /** The name of the model, for as long as the tool's list with it is still on its way. */
  readonly word: string | null;
}

const KEEP = {
  name: null,
  role: null,
  color: null,
  faceSeed: null,
  instructions: null,
  browserMode: null,
  tools: null,
  folders: null,
  pinned: null,
} as const;

const ofRole = (
  controls: readonly SessionControl[] | null,
  role: SessionControl['role'],
): SessionControl | undefined =>
  controls?.find((control) => control.role === role && control.options.length > 0);

/** The levels of an effort; a mode beside them belongs to one conversation of Code. */
const levels = (control: SessionControl): SessionControl => ({
  ...control,
  options: control.options.filter((option) => option.mode !== true),
});

export function AgentModel({
  agent,
  providers,
}: {
  readonly agent: Agent;
  readonly providers: readonly ProviderStatus[];
}) {
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [open, setOpen] = useState(false);
  const now = pressed !== null && pressed.at === agent.updatedAt ? pressed : agent;
  const tools = forAgents(providers).filter((provider) => provider.state === 'ready');
  const ready = tools.some((provider) => provider.id === now.providerId);
  const { controls } = useControls(ready ? now.providerId : null, now.controls);
  const model = ofRole(controls, 'model');
  const effort = ofRole(controls, 'effort');
  if (!ready || model === undefined) return null;

  const change = (providerId: string, wanted: Values, word: string | null): void => {
    const moves = providerId !== now.providerId;
    const next = moves ? wanted : { ...now.controls, ...wanted };
    setPressed({ at: agent.updatedAt, providerId, controls: next, word });
    host
      .call('agents.update', {
        id: agent.id,
        patch: { ...KEEP, providerId: moves ? providerId : null, controls: wanted },
      })
      .catch((error: unknown) => {
        setPressed(null);
        sayWhy(error);
      });
  };
  // Its own values before those of the list, which is read again after every change.
  const at = (control: SessionControl): string => now.controls[control.id] ?? control.value;
  const standing = model.options.find((option) => option.id === at(model));
  const word = standing?.label ?? pressed?.word ?? model.value;
  // Another tool was pressed: until its own list is here, the effort of the one before is not its.
  const level =
    standing === undefined
      ? undefined
      : (effort?.options.find((option) => option.id === at(effort)) ??
        effort?.options.find((option) => option.id === effort.value));
  return (
    <>
      <button
        type="button"
        className="pk-chip"
        aria-haspopup="dialog"
        aria-label={`${model.label}: ${word}`}
        onPointerDown={keepField}
        onClick={() => setOpen(true)}
      >
        <Mark tool={now.providerId} size={14} />
        <span>{word}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} label={model.label}>
        <Models
          tools={tools}
          now={now.providerId}
          model={{ ...model, value: at(model) }}
          onPick={(providerId, control, option) => {
            setOpen(false);
            if (providerId === now.providerId && option.id === at(model)) return;
            change(providerId, { [control.id]: option.id }, option.label);
          }}
        />
      </Sheet>
      {effort !== undefined && level !== undefined && (
        <Pick
          label={effort.label}
          icon={<Icon name="gauge" size={14} />}
          now={level.label}
          value={level.id}
          options={offered(levels(effort))}
          onPick={(value) => change(now.providerId, { [effort.id]: value }, null)}
        />
      )}
    </>
  );
}

interface ModelsProps {
  readonly tools: readonly ProviderStatus[];
  /** The tool it is on. */
  readonly now: string;
  readonly model: SessionControl;
  readonly onPick: (providerId: string, control: SessionControl, option: ControlOption) => void;
}

/** The models of its tool and, with others ready, theirs: the conversation goes on with either. */
function Models({ tools, now, model, onPick }: ModelsProps) {
  const s = useStrings(pocketStrings);
  const [shown, setShown] = useState(now);
  const others = useControls(shown === now ? null : shown, {});
  const list = shown === now ? model : ofRole(others.controls, 'model');
  return (
    <>
      <h2 className="pk-sheet-title">{model.label}</h2>
      {tools.length > 1 && (
        <div className="pk-tools" role="radiogroup" aria-label={s.tool}>
          {tools.map((tool) => (
            // biome-ignore lint/a11y/useSemanticElements: a capsule that fills when it is the one
            <button
              type="button"
              key={tool.id}
              role="radio"
              aria-checked={tool.id === shown}
              onPointerDown={keepField}
              onClick={() => setShown(tool.id)}
            >
              <Mark tool={tool.id} size={16} />
              {tool.name}
            </button>
          ))}
        </div>
      )}
      {list === undefined ? (
        <p className="pk-none">{others.error ?? <Spinner size={14} />}</p>
      ) : (
        <Choices
          label={list.label}
          value={shown === now ? list.value : null}
          options={offered(list)}
          onPick={(value) => {
            const option = list.options.find((one) => one.id === value);
            if (option !== undefined) onPick(shown, list, option);
          }}
        />
      )}
    </>
  );
}
