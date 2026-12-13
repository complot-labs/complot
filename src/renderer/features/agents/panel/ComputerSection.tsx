/** How the agent uses its browser: how much it may do without asking, its site rules, and clearing what it stored. */
import { type FormEvent, useEffect, useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import type { PolicyMode, SiteRule, SiteRuleKind } from '../../../../shared/browser';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Segmented } from '../../../ui/Segmented';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { toast } from '../../../ui/Toast';
import { fail, messageOf, updateAgent } from '../actions';
import { type AgentsStrings, agentsStrings } from '../strings';
import { profileOf } from '../tabs';

const MODES = [
  ['ask', 'modeAsk', 'modeAskLine'],
  ['guided', 'modeGuided', 'modeGuidedLine'],
  ['free', 'modeFree', 'modeFreeLine'],
] as const satisfies readonly (readonly [PolicyMode, keyof AgentsStrings, keyof AgentsStrings])[];

/** `example.com` or a full address, as the origin a rule is kept under; `null` when it is not a web address. */
function originOf(text: string): string | null {
  const raw = text.trim();
  if (raw === '') return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function SiteRules({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const profile = profileOf(agent.id);
  const [rules, setRules] = useState<readonly SiteRule[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState('');

  useEffect(() => {
    let live = true;
    const load = (): void => {
      host.call('browser.siteRules', { profile }).then(
        (list) => {
          if (live) setRules(list);
        },
        (error: unknown) => {
          if (live) setProblem(messageOf(error));
        },
      );
    };
    load();
    // An "Always allow" given on a card shows here at once.
    const off = host.on('browser.siteRulesChanged', (changed) => {
      if (changed.profile === profile) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [profile]);

  const set = (origin: string, rule: SiteRuleKind | null): void => {
    host.call('browser.setSiteRule', { profile, origin, rule }).then(setRules).catch(fail);
  };
  const add = (event: FormEvent): void => {
    event.preventDefault();
    const origin = originOf(adding);
    if (origin === null) {
      setProblem(s.siteInvalid);
      return;
    }
    setProblem(null);
    setAdding('');
    set(origin, 'allow');
  };

  return (
    <SettingsCard label={s.siteRules}>
      {rules.length === 0 && <p className="ag-detail-note">{s.siteRulesEmpty}</p>}
      {rules.map((rule) => (
        <div key={rule.origin} className="ag-site" data-site={rule.origin}>
          <span className="ag-site-origin">{rule.origin}</span>
          <Segmented
            label={s.siteRule(rule.origin)}
            value={rule.rule}
            onValueChange={(next) => set(rule.origin, next)}
            options={[
              { value: 'allow', label: s.siteAllow },
              { value: 'deny', label: s.siteDeny },
            ]}
          />
          <IconButton
            label={s.siteRemove}
            icon="x"
            size={24}
            onClick={() => set(rule.origin, null)}
          />
        </div>
      ))}
      <form className="ag-detail-block ag-site-add" onSubmit={add}>
        <Input
          size={28}
          value={adding}
          placeholder={s.sitePlaceholder}
          aria-label={s.siteRules}
          invalid={problem === s.siteInvalid}
          data-field="site-add"
          onChange={(event) => {
            setAdding(event.currentTarget.value);
            setProblem(null);
          }}
        />
        {adding.trim() !== '' && (
          <Button type="submit" size={28} variant="outline">
            {s.siteAdd}
          </Button>
        )}
      </form>
      {problem !== null && (
        <p className="ag-detail-note" role="alert">
          {problem}
        </p>
      )}
    </SettingsCard>
  );
}

export function ComputerSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  // "Free" asks nothing afterwards, so it asks once before.
  const pick = (mode: PolicyMode): void => {
    if (mode === agent.browserMode) return;
    if (mode !== 'free') {
      void updateAgent(agent.id, { browserMode: mode });
      return;
    }
    void confirm({
      title: s.modeFreeTitle(agent.name),
      body: s.modeFreeLine,
      confirmLabel: s.modeFreeConfirm,
      // A limit lifted, nothing lost: the warning tone, as the value itself is drawn.
      warn: true,
    }).then((yes) => {
      if (yes) void updateAgent(agent.id, { browserMode: mode });
    });
  };
  const clear = (): void => {
    void confirm({
      title: s.clearBrowsingTitle(agent.name),
      body: s.clearBrowsingBody,
      confirmLabel: s.clearBrowsingConfirm,
      danger: true,
    }).then((yes) => {
      if (!yes) return;
      host
        .call('browser.clearProfile', { profile: profileOf(agent.id) })
        .then(() => toast(s.clearBrowsingDone))
        .catch(fail);
    });
  };
  return (
    <>
      <SettingsCard label={s.browserMode}>
        <fieldset className="ag-modes" aria-label={s.browserMode}>
          {MODES.map(([mode, name, line]) => (
            <label
              key={mode}
              className="ag-mode"
              data-mode={mode}
              data-tone={mode === 'free' ? 'bad' : undefined}
              data-checked={agent.browserMode === mode ? '' : undefined}
            >
              <input
                type="radio"
                name={`browser-mode-${agent.id}`}
                checked={agent.browserMode === mode}
                onChange={() => pick(mode)}
              />
              <span className="ag-mode-dot" aria-hidden="true" />
              <span className="ag-mode-text">
                <span className="ag-mode-name">{s[name]}</span>
                <span className="ag-mode-line">{s[line]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <SettingsRow className="ag-row-inline" label={s.spending} helper={s.spendingLine}>
          <Segmented
            label={s.spending}
            value={agent.spending ?? 'ask'}
            onValueChange={(next) => void updateAgent(agent.id, { spending: next })}
            options={[
              { value: 'ask', label: s.spendingAsk },
              { value: 'never', label: s.spendingNever },
            ]}
          />
        </SettingsRow>
        <SettingsRow className="ag-row-inline" label={s.clearBrowsing} helper={s.clearBrowsingLine}>
          <Button size={28} variant="danger" data-action="clear-browsing" onClick={clear}>
            {s.clearBrowsingConfirm}
          </Button>
        </SettingsRow>
      </SettingsCard>
      <SiteRules agent={agent} />
    </>
  );
}
