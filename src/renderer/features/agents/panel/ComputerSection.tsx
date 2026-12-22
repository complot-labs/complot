/**
 * Its computer and where it may go: the sites it is signed in to there and its site rules (one
 * Sites card), and clearing what it stored. How much it may do without asking is in Permission,
 * just above.
 */
import { type FormEvent, useEffect, useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import { type SiteRule, type SiteRuleKind, siteName } from '../../../../shared/browser';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Segmented } from '../../../ui/Segmented';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { toast } from '../../../ui/Toast';
import { fail, messageOf } from '../actions';
import { agentsStrings } from '../strings';
import { profileOf } from '../tabs';
import { SignedInSites } from './AgentApps';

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

/** The sites it is signed in to, and the ones it may open or never opens. */
export function SiteRules({ agent }: { readonly agent: Agent }) {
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
      {/* Where it is signed in, then where it may or may not go. */}
      <SignedInSites agent={agent} />
      {rules.length === 0 && <p className="ag-detail-note">{s.siteRulesEmpty}</p>}
      {rules.map((rule) => (
        <div key={rule.origin} className="ag-site" data-site={rule.origin}>
          {/* The site by its name, as everywhere else; the full address on hover. */}
          <span className="ag-site-origin" title={rule.origin}>
            {siteName(rule.origin)}
          </span>
          <Segmented
            label={s.siteRule(siteName(rule.origin))}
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

/** Erases what its browser keeps, once the person confirms it. */
export function ClearBrowsing({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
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
    <SettingsRow className="ag-row-inline" label={s.clearBrowsing} tip={s.clearBrowsingLine}>
      <Button size={28} variant="danger" data-action="clear-browsing" onClick={clear}>
        {s.clearBrowsingConfirm}
      </Button>
    </SettingsRow>
  );
}
