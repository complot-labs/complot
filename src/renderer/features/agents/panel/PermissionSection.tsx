/**
 * How much the agent may do without asking, in one place: the level that rules
 * every ask of the app, what no level changes (passwords and card details), and
 * money, which keeps its own choice. The way out of an ask card leads here.
 */
import type { Agent, SpendingRule } from '../../../../shared/agents';
import type { PolicyMode } from '../../../../shared/browser';
import { levelOf, spendingAt } from '../../../../shared/levels';
import { useStrings } from '../../../lib/i18n';
import { confirm } from '../../../ui/ConfirmDialog';
import { RadioGroup } from '../../../ui/RadioGroup';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { updateAgent } from '../actions';
import { useControls } from '../controls';
import { LevelChoice } from '../LevelChoice';
import { useAgents } from '../store';
import { agentsStrings } from '../strings';

export function PermissionSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { providers } = useAgents();
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.id ?? null, agent.controls, provider?.state === 'ready');
  const controls = reading.controls ?? [];
  const level = levelOf(controls, agent.controls, agent.browserMode);
  // The level that asks nothing asks nothing afterwards, so it asks once before.
  const pick = (mode: PolicyMode): void => {
    if (mode === agent.browserMode) return;
    if (mode !== 'free') {
      void updateAgent(agent.id, { browserMode: mode });
      return;
    }
    void confirm({
      title: s.modeFreeTitle(agent.name),
      body: s.modeFreeBody,
      confirmLabel: s.modeFreeConfirm,
      // A limit lifted, nothing lost: the warning tone, as the value itself is drawn.
      warn: true,
    }).then((yes) => {
      if (yes) void updateAgent(agent.id, { browserMode: mode });
    });
  };
  // What money does now: "Without asking" exists only where nothing else asks.
  const spending = spendingAt(level, agent.spending ?? 'ask');
  const choices: { value: SpendingRule; label: string }[] = [
    { value: 'ask', label: s.spendingAsk },
    ...(level === 'free' ? [{ value: 'without' as const, label: s.spendingWithout }] : []),
    { value: 'never', label: s.spendingNever },
  ];
  return (
    <SettingsCard label={s.permission}>
      <LevelChoice
        name={`level-${agent.id}`}
        tool={provider?.name ?? ''}
        controls={controls}
        values={agent.controls}
        level={agent.browserMode}
        onPick={pick}
      />
      {agent.tools.browser && (
        // Three choices of a few words each do not fit side by side in a narrow panel (nor in
        // Spanish at its default width): one under the other, under the title, as the level is.
        // The choices say what they do; the note under them says what holds at every level.
        <SettingsRow label={s.spending} layout="stack">
          {(labelId) => (
            <RadioGroup
              labelledBy={labelId}
              value={spending}
              onValueChange={(next) => void updateAgent(agent.id, { spending: next })}
              options={choices}
            />
          )}
        </SettingsRow>
      )}
      {agent.tools.browser && <p className="ag-detail-note ag-level-keeps">{s.levelKeeps}</p>}
    </SettingsCard>
  );
}
