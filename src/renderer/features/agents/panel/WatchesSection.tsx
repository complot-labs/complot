/**
 * The agent's watches: a connected mail app the app itself looks at every few
 * minutes, waking the agent only with what is new. Each shows how it looks,
 * pauses, and its last looks.
 */
import { type FormEvent, type ReactElement, useId, useState } from 'react';
import type { Agent, ConnectedApp, Watch, WatchLook } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import type { Language } from '../../../../shared/i18n';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { Select } from '../../../ui/Select';
import { SettingsCard } from '../../../ui/Settings';
import { Stepper } from '../../../ui/Stepper';
import { Switch } from '../../../ui/Switch';
import { Textarea } from '../../../ui/Textarea';
import { openSettings } from '../../settings/dialog-store';
import { fail, messageOf } from '../actions';
import { useApps } from '../apps';
import { AppTile, serviceOf } from '../catalog/AppsPage';
import { type AppsStrings, appsStrings } from '../catalog/strings';
import { clock, clockOf, clockRange } from '../format';
import { useLevel } from '../level';
import { listedSiteOf, siteOf } from '../sites';
import { agentsStrings } from '../strings';
import { useWatches, useWatchLooks } from '../watches';

/**
 * Apps a watch of this agent can look at: signed in with their own account or
 * connected with a key, and able to list what arrives; or a site signed in to
 * on this agent's own computer that lists its unread mail.
 */
function watchable(app: ConnectedApp, agentId: string): boolean {
  if (app.transport.kind === 'site') {
    const service = app.transport.service;
    return (
      app.transport.agentId === agentId &&
      service !== null &&
      (catalogApp(service)?.site?.feed ?? null) !== null
    );
  }
  if (app.transport.kind !== 'account' && app.transport.kind !== 'key') return false;
  const service = app.transport.service;
  return service === null || catalogApp(service)?.watchable === true;
}

/** A site's feed the service does not document for this use: the watch says so. */
function undocumentedFeed(app: ConnectedApp | undefined): boolean {
  if (app === undefined) return false;
  const site = listedSiteOf(app);
  return site !== null && site.feed !== null && !site.feedDocumented;
}

interface Draft {
  readonly appId: string | null;
  readonly instruction: string;
  readonly everyMinutes: number;
  readonly quietOn: boolean;
  readonly from: string;
  readonly to: string;
  readonly perHour: number;
  readonly actsFreely: boolean;
}

function draftOf(watch: Watch | null, apps: readonly ConnectedApp[]): Draft {
  return {
    appId: watch?.appId ?? apps[0]?.id ?? null,
    instruction: watch?.instruction ?? '',
    everyMinutes: watch?.everyMinutes ?? 1,
    quietOn: watch?.quiet != null,
    from: watch?.quiet?.from ?? '22:00',
    to: watch?.quiet?.to ?? '07:00',
    perHour: watch?.perHour ?? 6,
    actsFreely: watch?.actsFreely ?? false,
  };
}

function WatchForm({
  agent,
  watch,
  apps,
  onDone,
}: {
  readonly agent: Agent;
  readonly watch: Watch | null;
  readonly apps: readonly ConnectedApp[];
  readonly onDone: () => void;
}) {
  const s = useStrings(appsStrings);
  const a = useStrings(agentsStrings);
  const ids = useId();
  const [draft, setDraft] = useState<Draft>(() => draftOf(watch, apps));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (part: Partial<Draft>): void => {
    setDraft((before) => ({ ...before, ...part }));
    setProblem(null);
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy) return;
    const instruction = draft.instruction.trim();
    if (instruction === '' || draft.appId === null) {
      setProblem(s.watchInstruction);
      document.getElementById(`${ids}do`)?.focus();
      return;
    }
    const quiet = draft.quietOn ? { from: draft.from, to: draft.to } : null;
    setBusy(true);
    const call =
      watch === null
        ? host.call('agents.createWatch', {
            agentId: agent.id,
            appId: draft.appId,
            instruction,
            everyMinutes: draft.everyMinutes,
            quiet,
            perHour: draft.perHour,
            actsFreely: onSite ? false : draft.actsFreely,
          })
        : host.call('agents.updateWatch', {
            id: watch.id,
            patch: {
              instruction,
              everyMinutes: draft.everyMinutes,
              quiet,
              perHour: draft.perHour,
              actsFreely: onSite ? false : draft.actsFreely,
            },
          });
    call.then(onDone, (error: unknown) => {
      setBusy(false);
      setProblem(messageOf(error));
    });
  };

  const chosen = apps.find((app) => app.id === draft.appId);
  // In an agent's browser, sending and deleting always ask: there is no switch to say otherwise.
  const onSite = chosen !== undefined && siteOf(chosen) !== null;
  const free = useLevel(agent) === 'free';
  return (
    <form className="ag-routine-form" onSubmit={submit} data-form="watch">
      {watch === null && apps.length > 1 && (
        <div className="ag-field">
          <span id={`${ids}app`}>{s.watchApp}</span>
          <Select
            size={28}
            labelledBy={`${ids}app`}
            value={draft.appId}
            onValueChange={(appId) => change({ appId })}
            options={apps.map((app) => ({ value: app.id, label: app.name }))}
          />
        </div>
      )}
      <label className="ag-field" htmlFor={`${ids}do`}>
        <span>{s.watchInstruction}</span>
        <Textarea
          id={`${ids}do`}
          rows={3}
          maxHeight="9rem"
          value={draft.instruction}
          placeholder={s.watchInstructionHint}
          autoFocus
          onChange={(event) => change({ instruction: event.currentTarget.value })}
        />
      </label>
      <div className="ag-watch-pair">
        <div className="ag-field">
          <span id={`${ids}every`}>{s.watchEvery}</span>
          <Stepper
            value={draft.everyMinutes}
            min={1}
            max={60}
            unit={a.settingsMinutes}
            labelledBy={`${ids}every`}
            onValueChange={(everyMinutes) => change({ everyMinutes })}
          />
        </div>
        <div className="ag-field">
          <span id={`${ids}hour`}>{s.watchPerHour}</span>
          <Stepper
            value={draft.perHour}
            min={1}
            max={60}
            labelledBy={`${ids}hour`}
            onValueChange={(perHour) => change({ perHour })}
          />
        </div>
      </div>
      <div className="ag-field">
        <div className="ag-watch-switch">
          <span id={`${ids}quiet`}>{s.watchQuiet}</span>
          <Switch
            labelledBy={`${ids}quiet`}
            checked={draft.quietOn}
            onCheckedChange={(quietOn) => change({ quietOn })}
          />
        </div>
        {draft.quietOn && (
          <div className="ag-routine-when">
            <Input
              size={28}
              type="time"
              value={draft.from}
              aria-label={s.watchQuietFrom}
              onChange={(event) => change({ from: event.currentTarget.value || '22:00' })}
            />
            <span className="ag-watch-dash">–</span>
            <Input
              size={28}
              type="time"
              value={draft.to}
              aria-label={s.watchQuietTo}
              onChange={(event) => change({ to: event.currentTarget.value || '07:00' })}
            />
          </div>
        )}
      </div>
      {free ? (
        // Its permission asks nothing: the switch does not apply, and the line says why.
        <div className="ag-field">
          <span className="ag-watch-hint" data-warn="">
            {s.watchFree}
          </span>
        </div>
      ) : onSite ? (
        <div className="ag-field">
          <span className="ag-watch-hint">{s.watchSiteAsks}</span>
          {undocumentedFeed(chosen) && (
            <span className="ag-watch-hint">{s.watchSiteFeed(chosen?.name ?? '')}</span>
          )}
        </div>
      ) : (
        <div className="ag-field">
          <div className="ag-watch-switch">
            <span id={`${ids}acts`}>{s.watchActs}</span>
            <Switch
              labelledBy={`${ids}acts`}
              checked={draft.actsFreely}
              onCheckedChange={(actsFreely) => change({ actsFreely })}
            />
          </div>
          <span className="ag-watch-hint" data-warn={draft.actsFreely ? '' : undefined}>
            {s.watchActsLine}
          </span>
        </div>
      )}
      {problem !== null && (
        <p className="ag-routine-preview" role="status" data-problem="">
          {problem}
        </p>
      )}
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={28} onClick={onDone}>
          {s.watchCancel}
        </Button>
        <Button type="submit" size={28} variant="primary" loading={busy} data-action="save-watch">
          {s.watchSave}
        </Button>
      </div>
    </form>
  );
}

function WatchEditor({
  agent,
  watch,
  apps,
  trigger,
  open,
  onOpenChange,
}: {
  readonly agent: Agent;
  readonly watch: Watch | null;
  readonly apps: readonly ConnectedApp[];
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const s = useStrings(appsStrings);
  return (
    <Popover
      trigger={trigger}
      title={watch === null ? s.watchAdd : s.watchEdit}
      side="left"
      align="start"
      open={open}
      onOpenChange={onOpenChange}
      className="ag-routine-pop"
    >
      {open && (
        <WatchForm agent={agent} watch={watch} apps={apps} onDone={() => onOpenChange(false)} />
      )}
    </Popover>
  );
}

/** How a watch looks, in one line: the app, its interval, its ceiling, its quiet hours. */
function howWords(watch: Watch, app: string, language: Language, s: AppsStrings): string[] {
  const parts = [s.watchEveryWords(watch.everyMinutes), s.watchPerHourWords(watch.perHour)];
  if (app !== '') parts.unshift(app);
  if (watch.quiet !== null) {
    parts.push(
      s.watchQuietWords(clockOf(watch.quiet.from, language), clockOf(watch.quiet.to, language)),
    );
  }
  if (!watch.active) parts.unshift(s.watchPaused);
  return parts;
}

/**
 * Parts of a line joined by "·": the line breaks only between them and a part is kept whole
 * (a long one may still wrap inside rather than run out of the card). Each part carries its
 * dot before it; the dot of a part that starts a line stands outside the box, so no line
 * starts or ends with one.
 */
function Parts({ parts }: { readonly parts: readonly string[] }) {
  return (
    <span className="ag-parts">
      {parts.map((part) => (
        <span key={part} className="ag-part" data-long={part.length > 48 ? '' : undefined}>
          {part}
        </span>
      ))}
    </span>
  );
}

/** One entry of the log: what the look found and did. */
function lookWords(look: WatchLook, s: AppsStrings, site: boolean): string {
  switch (look.outcome) {
    case 'first':
      return s.lookFirst(look.found);
    case 'nothingNew':
      return s.lookNothing(look.looks);
    case 'woke':
      return s.lookWoke(look.found);
    case 'ceiling':
      return s.lookCeiling(look.found);
    case 'quiet':
      return s.lookQuiet;
    case 'paused':
      return s.lookPaused;
    default:
      switch (look.reason) {
        case 'lapsed':
          return s.lookLapsed;
        case 'noLister':
          return site ? s.lookNoFeed : s.lookNoLister;
        case 'unreachable':
          return s.lookUnreachable;
        case 'appGone':
          return s.lookAppGone;
        default:
          return s.lookFailed(look.detail ?? '');
      }
  }
}

function WatchLog({ watch, site }: { readonly watch: Watch; readonly site: boolean }) {
  const s = useStrings(appsStrings);
  const language = useLanguage();
  const looks = useWatchLooks(watch.id);
  if (looks.phase !== 'ready') return null;
  if (looks.list.length === 0) {
    return <p className="ag-watch-log-none">{s.watchNoLooks}</p>;
  }
  return (
    <ol className="ag-watch-log" aria-label={s.watchLog}>
      {looks.list.map((look) => (
        <li key={look.id} data-outcome={look.outcome}>
          <span className="ag-watch-log-at">
            {look.looks > 1 ? clockRange(look.at, look.until, language) : clock(look.at, language)}
          </span>
          <span className="ag-watch-log-what">{lookWords(look, s, site)}</span>
        </li>
      ))}
    </ol>
  );
}

function WatchRow({
  agent,
  watch,
  apps,
}: {
  readonly agent: Agent;
  readonly watch: Watch;
  readonly apps: readonly ConnectedApp[];
}) {
  const s = useStrings(appsStrings);
  const language = useLanguage();
  const [editing, setEditing] = useState(false);
  const all = useApps();
  const app = all.apps.find((entry) => entry.id === watch.appId);
  const name = app?.name ?? '';
  const remove = (): void => {
    void confirm({
      title: s.watchRemoveTitle,
      body: s.watchRemoveBody,
      confirmLabel: s.watchRemove,
      danger: true,
    }).then((yes) => {
      if (yes) void host.call('agents.removeWatch', { id: watch.id }).catch(fail);
    });
  };
  return (
    <li className="ag-watch" data-watch={watch.id} data-active={watch.active ? '' : undefined}>
      <div className="ag-watch-head">
        <AppTile name={name} service={app === undefined ? null : serviceOf(app)} size={20} />
        <div className="ag-routine-text">
          <span className="ag-routine-name ag-watch-said">{watch.instruction}</span>
          {/* One grey line: how it looks, and for a site, that what it reads is not documented. */}
          <span className="ag-routine-when-words">
            <Parts
              parts={[
                ...howWords(watch, name, language, s),
                ...(undocumentedFeed(app) ? s.watchSiteFeed(name).split(' · ') : []),
              ]}
            />
          </span>
          {watch.actsFreely && <span className="ag-watch-acts">{s.watchActsWords}</span>}
        </div>
        {/* The controls stand on the title's line, however many lines are under it. */}
        <div className="ag-watch-controls">
          <Switch
            label={watch.active ? s.watchPause : s.watchResume}
            checked={watch.active}
            onCheckedChange={(active) =>
              void host.call('agents.setWatchActive', { id: watch.id, active }).catch(fail)
            }
          />
          <WatchEditor
            agent={agent}
            watch={watch}
            apps={apps}
            open={editing}
            onOpenChange={setEditing}
            trigger={<IconButton label={s.watchEdit} icon="pencil" size={24} />}
          />
          <Menu
            side="bottom"
            align="end"
            trigger={<IconButton label={s.watchRemove} icon="ellipsis" size={24} />}
          >
            <MenuItem icon="trash" tone="danger" onSelect={remove}>
              {s.watchRemove}
            </MenuItem>
          </Menu>
        </div>
      </div>
      <WatchLog watch={watch} site={app?.transport.kind === 'site'} />
    </li>
  );
}

export function WatchesSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(appsStrings);
  const watches = useWatches(agent.id);
  const apps = useApps();
  const [creating, setCreating] = useState(false);
  const usable = apps.apps.filter((app) => watchable(app, agent.id));
  return (
    <SettingsCard label={s.watches}>
      <div className="ag-detail-block">
        {watches.phase === 'error' && <p className="ag-detail-note">{watches.error}</p>}
        {watches.list.length > 0 && (
          <ul className="ag-routines">
            {watches.list.map((watch) => (
              <WatchRow key={watch.id} agent={agent} watch={watch} apps={usable} />
            ))}
          </ul>
        )}
        {watches.phase === 'ready' && watches.list.length === 0 && usable.length > 0 && (
          <p className="ag-detail-note">{s.watchNone}</p>
        )}
        {apps.phase === 'ready' && usable.length === 0 ? (
          <>
            <p className="ag-detail-note">{s.watchNeedsApp}</p>
            <div className="ag-detail-start">
              <Button size={28} icon="settings" onClick={() => openSettings('apps')}>
                {s.watchOpenApps}
              </Button>
            </div>
          </>
        ) : (
          <div className="ag-detail-start">
            <WatchEditor
              agent={agent}
              watch={null}
              apps={usable}
              open={creating}
              onOpenChange={setCreating}
              trigger={
                <Button size={28} icon="plus" className="ag-slot-action" data-action="new-watch">
                  {s.watchAdd}
                </Button>
              }
            />
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
