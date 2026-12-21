/**
 * A project's checks in Settings › Code, beside its run scripts: the ones found in the project
 * (each can be taken out), the person's own commands, whether tests run after each turn, and
 * whether a failure goes to the agent by itself.
 */
import './checks.css';
import { useEffect, useState } from 'react';
import type { ChecksConfig, OwnCheck, ProjectChecks } from '../../../../shared/checks';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Switch } from '../../../ui/Switch';
import { report } from './report';
import { checksStrings } from './strings';

const clean = (list: readonly OwnCheck[]): OwnCheck[] =>
  list
    .map((check) => ({ name: check.name.trim(), command: check.command.trim() }))
    .filter((check) => check.name !== '' && check.command !== '');

export function ChecksCard({ projectId }: { readonly projectId: string }) {
  const s = useStrings(checksStrings);
  const [view, setView] = useState<ProjectChecks | null>(null);
  const [own, setOwn] = useState<readonly OwnCheck[]>([]);
  const signature = JSON.stringify(view?.config.own ?? []);

  useEffect(() => {
    let live = true;
    host.call('checks.project', { projectId }).then((next) => {
      if (live) setView(next);
    }, report);
    const off = host.on('checks.projectChanged', (next) => {
      if (next.projectId === projectId) setView(next);
    });
    return () => {
      live = false;
      off();
    };
  }, [projectId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` is the saved list, as text
  useEffect(() => setOwn(view?.config.own ?? []), [signature]);

  if (view === null) return null;
  const save = (config: Partial<ChecksConfig>): void => {
    host.call('checks.setProject', { projectId, config }).then(setView, report);
  };
  const commit = (next: readonly OwnCheck[]): void => {
    const list = clean(next);
    if (JSON.stringify(list) !== signature) save({ own: list });
  };
  const change = (index: number, patch: Partial<OwnCheck>): void =>
    setOwn((previous) =>
      previous.map((check, at) => (at === index ? { ...check, ...patch } : check)),
    );
  const found = view.checks.filter((check) => check.found);
  const hasTests = view.checks.some((check) => check.tests) || view.config.testsAfterTurn;
  const anything = view.checks.length > 0 || view.config.sendFailures;

  return (
    <SettingsCard
      label={s.card}
      trailing={
        view.removed.length > 0 ? (
          <Button size={24} variant="quiet" onClick={() => save({ removed: [] })}>
            {s.useFound}
          </Button>
        ) : undefined
      }
    >
      <div className="settings-block settings-scripts">
        {found.map((check) => (
          <div key={check.id} className="settings-script-row checks-found-row">
            <span className="checks-found-name">{check.name}</span>
            <span className="checks-found-command">
              <span title={check.command}>{check.command}</span>
              {check.tests && <span className="checks-tag">{s.tests}</span>}
            </span>
            <IconButton
              label={s.removeCheck(check.name)}
              icon="x"
              size={28}
              onClick={() => save({ removed: [...view.config.removed, check.id] })}
            />
          </div>
        ))}
        {own.map((check, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the rows are edited in place; their order is their identity
          <div key={index} className="settings-script-row">
            <Input
              size={28}
              aria-label={s.checkName}
              placeholder={s.checkName}
              value={check.name}
              onChange={(event) => change(index, { name: event.target.value })}
              onBlur={() => commit(own)}
            />
            <Input
              size={28}
              aria-label={s.checkCommand}
              placeholder={s.checkCommand}
              className="font-code"
              value={check.command}
              onChange={(event) => change(index, { command: event.target.value })}
              onBlur={() => commit(own)}
            />
            <IconButton
              label={s.removeCheck(check.name)}
              icon="x"
              size={28}
              onClick={() => {
                const next = own.filter((_, at) => at !== index);
                setOwn(next);
                commit(next);
              }}
            />
          </div>
        ))}
        {/* Pulled out by its own padding: the glyph stands on the fields' left edge. */}
        <Button
          size={28}
          variant="quiet"
          icon="plus"
          className={found.length + own.length > 0 ? '-ml-12' : undefined}
          onClick={() => setOwn([...own, { name: '', command: '' }])}
        >
          {s.addCheck}
        </Button>
      </div>
      {hasTests && (
        <SettingsRow label={s.testsAfterTurn} tip={s.testsAfterTurnTip}>
          {(labelId) => (
            <Switch
              labelledBy={labelId}
              checked={view.config.testsAfterTurn}
              onCheckedChange={(checked) => save({ testsAfterTurn: checked })}
            />
          )}
        </SettingsRow>
      )}
      {anything && (
        <SettingsRow label={s.sendFailures} tip={s.sendFailuresTip}>
          {(labelId) => (
            <Switch
              labelledBy={labelId}
              checked={view.config.sendFailures}
              onCheckedChange={(checked) => save({ sendFailures: checked })}
            />
          )}
        </SettingsRow>
      )}
    </SettingsCard>
  );
}
