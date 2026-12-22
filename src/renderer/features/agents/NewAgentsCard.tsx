/**
 * Settings › Agents › New agents: the tool and model an agent the person makes starts with, that
 * tool's own mode in its own words, and how much it does on sites and apps without asking. What
 * asks nothing is not here: it is given to one agent, by hand. An agent another agent makes takes
 * the limits of the one that makes it.
 */
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../lib/settings';
import { Segmented, SettingsCard, SettingsRow } from '../../ui';
import { OpenSideProvider } from '../../ui/open-side';
import type { ProviderPick } from '../composer';
import { ControlSelect, offered } from '../settings/ControlSelect';
import { rowDomId } from '../settings/RowView';
import { fail } from './actions';
import { useControls, useStartValues } from './controls';
import { forAgents } from './model';
import { startTool } from './new-agent-start';
import { useAgents } from './store';
import { agentsStrings } from './strings';
import { ToolControls } from './ToolControls';

/** Keeps values of one tool's controls for new agents; `null` forgets one. */
function keep(tool: string, values: Readonly<Record<string, string | null>>): void {
  const all = getSetting('agents.newControls');
  const next: Record<string, string> = { ...all[tool] };
  for (const [id, value] of Object.entries(values)) {
    if (value === null) delete next[id];
    else next[id] = value;
  }
  const { [tool]: _, ...others } = all;
  void setSetting(
    'agents.newControls',
    Object.keys(next).length === 0 ? others : { ...others, [tool]: next },
  ).catch(fail);
}

export function NewAgentsCard() {
  const s = useStrings(agentsStrings);
  const { agents, providers } = useAgents();
  const chosen = useSetting('agents.newProvider');
  const kept = useSetting('agents.newControls');
  const level = useSetting('agents.newLevel');
  const tools = forAgents(providers);
  const tool = startTool(tools, agents, chosen);
  const live = tool?.state === 'ready';
  const values = useStartValues(tool?.id ?? null, tool === null ? undefined : kept[tool.id], live);
  const reading = useControls(tool?.id ?? null, values, live);
  const controls = reading.controls ?? [];
  const pick = ({ providerId, modelId }: ProviderPick): void => {
    void setSetting('agents.newProvider', providerId).catch(fail);
    // The model control's id is that tool's to name: it is read with its controls.
    host.call('sessions.controls', { providerId, values: {} }).then((list) => {
      const model = list.find((control) => control.role === 'model');
      if (model !== undefined) keep(providerId, { [model.id]: modelId });
    }, fail);
  };
  const mine = tool === null ? {} : (kept[tool.id] ?? {});
  const modelIds = controls
    .filter((control) => control.role !== 'access' && mine[control.id] !== undefined)
    .map((control) => control.id);
  return (
    <SettingsCard label={s.settingsNew}>
      {tool !== null && live && (
        <SettingsRow
          id={rowDomId('agents', 'new-model')}
          label={s.fieldModel}
          {...(chosen === '' && modelIds.length === 0
            ? {}
            : {
                defaultText: s.settingsNewLast,
                onReset: () => {
                  void setSetting('agents.newProvider', '').catch(fail);
                  keep(tool.id, Object.fromEntries(modelIds.map((id) => [id, null])));
                },
              })}
        >
          {/* The look of the choices under it, and its box downward: up, it left the dialog. */}
          <OpenSideProvider value="bottom">
            <span className="settings-model">
              <ToolControls
                scopeKey="agent:settings"
                providers={providers}
                provider={tool}
                controls={controls}
                onControlChange={(id, value) => {
                  if (chosen !== tool.id)
                    void setSetting('agents.newProvider', tool.id).catch(fail);
                  keep(tool.id, { [id]: value });
                }}
                onProviderChange={pick}
                text="ui"
              />
            </span>
          </OpenSideProvider>
        </SettingsRow>
      )}
      {tool !== null &&
        live &&
        controls
          .filter((control) => control.role === 'access' && offered(control).length > 1)
          .map((control) => (
            <SettingsRow
              key={control.id}
              label={control.label}
              {...(mine[control.id] === undefined
                ? {}
                : { onReset: () => keep(tool.id, { [control.id]: null }) })}
            >
              {(labelId) => (
                <ControlSelect
                  providerId={tool.id}
                  control={control}
                  labelId={labelId}
                  onPick={(value) => keep(tool.id, { [control.id]: value })}
                />
              )}
            </SettingsRow>
          ))}
      <SettingsRow
        id={rowDomId('agents', 'new-level')}
        label={s.permission}
        tip={level === 'ask' ? s.modeAskLine : s.modeGuidedLine}
        {...(level === 'guided'
          ? {}
          : {
              defaultText: s.modeGuided,
              onReset: () => void setSetting('agents.newLevel', 'guided').catch(fail),
            })}
      >
        <Segmented
          label={s.permission}
          value={level}
          onValueChange={(next) => void setSetting('agents.newLevel', next).catch(fail)}
          options={[
            { value: 'ask', label: s.modeAsk },
            { value: 'guided', label: s.modeGuided },
          ]}
        />
      </SettingsRow>
    </SettingsCard>
  );
}
