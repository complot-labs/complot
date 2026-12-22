/**
 * What the agent asks before it does it, in one place: the tool's own mode in the tool's words,
 * the level that rules every ask of the app, and money, which keeps its own choice. The way out
 * of an ask card leads here.
 */
import type { ReactNode } from 'react';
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

export function PermissionSection({
  agent,
  modes,
}: {
  readonly agent: Agent;
  /** The tool's own access controls, first: they decide what its own steps ask. */
  readonly modes: ReactNode;
}) {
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
    <SettingsCard>
      {modes}
      {/* What holds at every level (it never types a password or a card) is said on its name. */}
      <SettingsRow
        label={s.permission}
        layout="stack"
        className="ag-level-row"
        {...(agent.tools.browser ? { tip: s.levelKeeps } : {})}
      >
        <LevelChoice
          name={`level-${agent.id}`}
          tool={provider?.name ?? ''}
          controls={controls}
          values={agent.controls}
          level={agent.browserMode}
          onPick={pick}
        />
      </SettingsRow>
      {agent.tools.browser && (
        // Three choices of a few words each do not fit side by side in a narrow panel (nor in
        // Spanish at its default width): one under the other, under the title, as the level is.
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
    </SettingsCard>
  );
}
