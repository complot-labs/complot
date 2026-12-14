/**
 * The agent's watches, every kind drawn the same way: a page, an address, an
 * app's tool, mail. One row each: the kind's glyph, the name, then in the
 * second ink how often it looks and when it last looked or changed. Each row
 * has its switch, its log, Edit and Remove. A watch that stopped on its own
 * says why and what to do; an ended one can start again.
 *
 * Mail and addresses can be made here by hand; a page is chosen by the agent
 * (the empty state says to ask it).
 */
import { type FormEvent, type ReactElement, useId, useRef, useState } from 'react';
import type { Agent, ConnectedApp, Watch, WatchLook } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import type { Language } from '../../../../shared/i18n';
import { CONDITION_LIMIT, REASON_LIMIT } from '../../../../shared/routine-life';
import {
  paceOf,
  WATCH_FLOOR,
  type WatchLife,
  type WatchTest,
  type WatchTestKind,
} from '../../../../shared/watch-kinds';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { Icon } from '../../../ui/Icon';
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
import { type AppsStrings, appsStrings } from '../catalog/strings';
import { clock, clockOf, clockRange, whenWords } from '../format';
import { useLevel } from '../level';
import { listedSiteOf, siteOf } from '../sites';
import { type AgentsStrings, agentsStrings } from '../strings';
import {
  useSecondsOnScreen,
  useWatches,
  useWatchLooks,
  type WatchShape,
  watchGlyph,
  watchShape,
  watchState,
} from '../watches';

/**
 * Apps a mail watch of this agent can look at: signed in with their own account or
 * connected with a key, and able to list what arrives; or a site signed in to on this
 * agent's own computer that lists its unread mail.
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

/** How often a watch may look: from its kind's floor up to once a day. */
const PACES = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400] as const;

function pacesFor(watch: Pick<Watch, 'target'> | null, shape: WatchShape): readonly number[] {
  const floor =
    shape === 'mail'
      ? 60
      : shape === 'address'
        ? WATCH_FLOOR.address
        : WATCH_FLOOR[paceOf(watch?.target ?? null)];
  return PACES.filter((seconds) => seconds >= floor);
}

type Lasts = 'always' | 'until' | 'when' | 'once';

interface Draft {
  readonly shape: WatchShape;
  readonly appId: string | null;
  readonly name: string;
  readonly url: string;
  readonly part: string;
  readonly test: WatchTestKind;
  readonly words: string;
  readonly value: string;
  readonly instruction: string;
  readonly everySeconds: number;
  readonly quietOn: boolean;
  readonly from: string;
  readonly to: string;
  readonly perHour: number;
  readonly actsFreely: boolean;
  readonly reason: string;
  readonly lasts: Lasts;
  readonly endDate: string;
  readonly endTime: string;
  readonly condition: string;
}

function lastsOf(
  life: WatchLife | null,
): Pick<Draft, 'lasts' | 'endDate' | 'endTime' | 'condition'> {
  const none = { endDate: '', endTime: '23:59', condition: '' };
  if (life === null || life.kind === 'always') return { lasts: 'always', ...none };
  if (life.kind === 'once') return { lasts: 'once', ...none };
  if (life.kind === 'when') return { lasts: 'when', ...none, condition: life.condition };
  const [date = '', time = '23:59'] = life.at.split('T');
  return { lasts: 'until', ...none, endDate: date, endTime: time };
}

function testFields(test: WatchTest | null): Pick<Draft, 'test' | 'words' | 'value'> {
  if (test === null) return { test: 'changes', words: '', value: '' };
  if (test.kind === 'appears' || test.kind === 'disappears') {
    return { test: test.kind, words: test.text, value: '' };
  }
  if (test.kind === 'above' || test.kind === 'below') {
    return { test: test.kind, words: '', value: String(test.value) };
  }
  return { test: test.kind, words: '', value: '' };
}

function draftOf(watch: Watch | null, shape: WatchShape, apps: readonly ConnectedApp[]): Draft {
  const target = watch?.target ?? null;
  const part = target !== null && target.kind === 'address' ? (target.part ?? '') : '';
  return {
    shape,
    appId: watch?.appId ?? apps[0]?.id ?? null,
    name: watch?.name ?? '',
    url: target !== null && target.kind !== 'app' ? target.url : '',
    part,
    ...testFields(watch?.test ?? null),
    instruction: watch?.instruction ?? '',
    everySeconds: watch?.everySeconds ?? (shape === 'mail' ? 60 : 300),
    quietOn: watch?.quiet != null,
    from: watch?.quiet?.from ?? '22:00',
    to: watch?.quiet?.to ?? '07:00',
    perHour: watch?.perHour ?? 6,
    actsFreely: watch?.actsFreely ?? false,
    reason: watch?.reason ?? '',
    ...lastsOf(watch?.life ?? null),
  };
}

/** The test a form says, or the field still to fill. */
function testOf(draft: Draft): WatchTest | 'words' | 'value' {
  switch (draft.test) {
    case 'appears':
    case 'disappears': {
      const text = draft.words.trim();
      return text === '' ? 'words' : { kind: draft.test, text };
    }
    case 'above':
    case 'below': {
      const value = Number(draft.value.replace(',', '.'));
      return draft.value.trim() === '' || !Number.isFinite(value)
        ? 'value'
        : { kind: draft.test, value };
    }
    default:
      return { kind: draft.test };
  }
}

/** The life a form says, or the field still to fill. */
function lifeOf(draft: Draft): WatchLife | 'until' | 'when' {
  switch (draft.lasts) {
    case 'until':
      return draft.endDate === ''
        ? 'until'
        : { kind: 'until', at: `${draft.endDate}T${draft.endTime || '23:59'}` };
    case 'when': {
      const condition = draft.condition.trim();
      return condition === '' ? 'when' : { kind: 'when', condition };
    }
    case 'once':
      return { kind: 'once' };
    default:
      return { kind: 'always' };
  }
}

function WatchForm({
  agent,
  watch,
  apps,
  canAddress,
  onDone,
}: {
  readonly agent: Agent;
  readonly watch: Watch | null;
  readonly apps: readonly ConnectedApp[];
  readonly canAddress: boolean;
  readonly onDone: () => void;
}) {
  const s = useStrings(appsStrings);
  const a = useStrings(agentsStrings);
  const ids = useId();
  const [draft, setDraft] = useState<Draft>(() =>
    draftOf(
      watch,
      watch === null ? (apps.length > 0 ? 'mail' : 'address') : watchShape(watch),
      apps,
    ),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (part: Partial<Draft>): void => {
    setDraft((before) => ({ ...before, ...part }));
    setProblem(null);
  };
  const shape = draft.shape;
  const mail = shape === 'mail';
  const chosen = apps.find((app) => app.id === draft.appId);
  // In an agent's browser, sending and deleting always ask: there is no switch to say otherwise.
  const onSite = chosen !== undefined && siteOf(chosen) !== null;
  const paces = pacesFor(watch, shape);
  // At the level that asks nothing, a wake acts without asking whatever the watch says.
  const free = useLevel(agent) === 'free';

  const refuse = (message: string, field: string): void => {
    setProblem(message);
    document.getElementById(`${ids}${field}`)?.focus();
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy) return;
    const instruction = draft.instruction.trim();
    if (mail && (instruction === '' || draft.appId === null)) {
      refuse(s.watchInstruction, 'do');
      return;
    }
    const url = draft.url.trim();
    if (shape === 'address' && !/^https?:\/\/\S+$/i.test(url)) {
      refuse(s.watchAddress, 'url');
      return;
    }
    const test = mail ? null : testOf(draft);
    if (test === 'words' || test === 'value') {
      refuse(test === 'words' ? s.watchTestWords : s.watchTestNumber, 'test');
      return;
    }
    const life = lifeOf(draft);
    if (life === 'until' || life === 'when') {
      refuse(life === 'until' ? s.watchLastsDate : s.watchLastsCondition, life);
      return;
    }
    const quiet = draft.quietOn ? { from: draft.from, to: draft.to } : null;
    const reason = draft.reason.trim();
    const name = draft.name.trim();
    const actsFreely = mail && !onSite && draft.actsFreely;
    const part = draft.part.trim();
    setBusy(true);
    const call =
      watch === null
        ? host.call('agents.createWatch', {
            agentId: agent.id,
            ...(mail
              ? { appId: draft.appId, everyMinutes: Math.round(draft.everySeconds / 60) }
              : {
                  kind: 'address' as const,
                  target: {
                    kind: 'address' as const,
                    url,
                    part: part === '' ? null : part,
                  },
                  everySeconds: draft.everySeconds,
                  ...(test === null ? {} : { test }),
                  ...(name === '' ? {} : { name }),
                }),
            instruction,
            quiet,
            perHour: draft.perHour,
            actsFreely,
            reason: reason === '' ? null : reason,
            life,
          })
        : host.call('agents.updateWatch', {
            id: watch.id,
            patch: {
              ...(name === '' ? {} : { name }),
              instruction,
              everySeconds: draft.everySeconds,
              ...(test === null ? {} : { test }),
              ...(shape === 'address' && url !== '' ? { url } : {}),
              quiet,
              perHour: draft.perHour,
              actsFreely,
              reason: reason === '' ? null : reason,
              life,
            },
          });
    call.then(onDone, (error: unknown) => {
      setBusy(false);
      setProblem(messageOf(error));
    });
  };

  const kinds: { value: WatchShape; label: string }[] = [];
  if (apps.length > 0) kinds.push({ value: 'mail', label: s.watchKindMail });
  if (canAddress) kinds.push({ value: 'address', label: s.watchKindAddress });
  return (
    <form className="ag-routine-form" onSubmit={submit} data-form="watch" data-shape={shape}>
      {watch === null && kinds.length > 1 && (
        <div className="ag-field">
          <span id={`${ids}kind`}>{s.watchKind}</span>
          <Select
            size={28}
            labelledBy={`${ids}kind`}
            value={shape}
            onValueChange={(value) =>
              change({ shape: value, everySeconds: value === 'mail' ? 60 : 300 })
            }
            options={kinds}
          />
        </div>
      )}
      {watch === null && mail && apps.length > 1 && (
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
      {!mail && (
        <label className="ag-field" htmlFor={`${ids}name`}>
          <span>{s.watchName}</span>
          <Input
            id={`${ids}name`}
            size={28}
            value={draft.name}
            maxLength={80}
            onChange={(event) => change({ name: event.currentTarget.value })}
          />
        </label>
      )}
      {shape === 'address' && (
        <>
          <label className="ag-field" htmlFor={`${ids}url`}>
            <span>{s.watchAddress}</span>
            <Input
              id={`${ids}url`}
              size={28}
              type="url"
              value={draft.url}
              placeholder={s.watchAddressHint}
              data-field="url"
              onChange={(event) => change({ url: event.currentTarget.value })}
            />
          </label>
          {watch === null && (
            <label className="ag-field" htmlFor={`${ids}part`}>
              <span>{s.watchPart}</span>
              <Input
                id={`${ids}part`}
                size={28}
                value={draft.part}
                placeholder={s.watchPartHint}
                data-field="part"
                onChange={(event) => change({ part: event.currentTarget.value })}
              />
            </label>
          )}
        </>
      )}
      {!mail && (
        <div className="ag-field">
          <span id={`${ids}wake`}>{s.watchWake}</span>
          <Select
            size={28}
            labelledBy={`${ids}wake`}
            value={draft.test}
            onValueChange={(test) => change({ test })}
            options={[
              { value: 'changes', label: s.watchTestChanges },
              { value: 'appears', label: s.watchTestAppears },
              { value: 'disappears', label: s.watchTestDisappears },
              { value: 'above', label: s.watchTestAbove },
              { value: 'below', label: s.watchTestBelow },
              { value: 'gains', label: s.watchTestGains },
            ]}
          />
          {(draft.test === 'appears' || draft.test === 'disappears') && (
            <Input
              id={`${ids}test`}
              size={28}
              value={draft.words}
              aria-label={s.watchTestWords}
              placeholder={s.watchTestWords}
              onChange={(event) => change({ words: event.currentTarget.value })}
            />
          )}
          {(draft.test === 'above' || draft.test === 'below') && (
            <Input
              id={`${ids}test`}
              size={28}
              inputMode="decimal"
              value={draft.value}
              aria-label={s.watchTestNumber}
              placeholder={s.watchTestNumber}
              onChange={(event) => change({ value: event.currentTarget.value })}
            />
          )}
        </div>
      )}
      <label className="ag-field" htmlFor={`${ids}do`}>
        <span>{mail ? s.watchInstruction : s.watchOnChange}</span>
        <Textarea
          id={`${ids}do`}
          rows={mail ? 3 : 2}
          maxHeight="9rem"
          value={draft.instruction}
          placeholder={mail ? s.watchInstructionHint : s.watchOnChangeHint}
          autoFocus={mail}
          onChange={(event) => change({ instruction: event.currentTarget.value })}
        />
      </label>
      <div className="ag-watch-pair">
        <div className="ag-field">
          <span id={`${ids}every`}>{s.watchEvery}</span>
          {mail ? (
            <Stepper
              value={Math.max(1, Math.round(draft.everySeconds / 60))}
              min={1}
              max={60}
              unit={a.settingsMinutes}
              labelledBy={`${ids}every`}
              onValueChange={(minutes) => change({ everySeconds: minutes * 60 })}
            />
          ) : (
            <Select
              size={28}
              labelledBy={`${ids}every`}
              value={String(draft.everySeconds)}
              onValueChange={(value) => change({ everySeconds: Number(value) })}
              options={(paces.includes(draft.everySeconds)
                ? paces
                : [...paces, draft.everySeconds].sort((x, y) => x - y)
              ).map((seconds) => ({ value: String(seconds), label: s.watchPace(seconds) }))}
            />
          )}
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
      <label className="ag-field" htmlFor={`${ids}reason`}>
        <span>{s.watchReason}</span>
        <Input
          id={`${ids}reason`}
          size={28}
          value={draft.reason}
          maxLength={REASON_LIMIT}
          placeholder={s.watchReasonHint}
          data-field="reason"
          onChange={(event) => change({ reason: event.currentTarget.value })}
        />
      </label>
      <div className="ag-field">
        <span id={`${ids}lasts`}>{s.watchLasts}</span>
        <Select
          size={28}
          labelledBy={`${ids}lasts`}
          value={draft.lasts}
          onValueChange={(lasts) => change({ lasts })}
          options={[
            { value: 'always', label: s.watchLastsAlways },
            { value: 'until', label: s.watchLastsUntil },
            { value: 'when', label: s.watchLastsWhen },
            { value: 'once', label: s.watchLastsOnce },
          ]}
        />
        {draft.lasts === 'until' && (
          <div className="ag-routine-when">
            <Input
              id={`${ids}until`}
              size={28}
              type="date"
              value={draft.endDate}
              aria-label={s.watchLastsDate}
              onChange={(event) => change({ endDate: event.currentTarget.value })}
            />
            <Input
              size={28}
              type="time"
              value={draft.endTime}
              aria-label={s.watchLastsTime}
              onChange={(event) => change({ endTime: event.currentTarget.value || '23:59' })}
            />
          </div>
        )}
        {draft.lasts === 'when' && (
          <Input
            id={`${ids}when`}
            size={28}
            value={draft.condition}
            maxLength={CONDITION_LIMIT}
            aria-label={s.watchLastsCondition}
            placeholder={s.watchLastsConditionHint}
            onChange={(event) => change({ condition: event.currentTarget.value })}
          />
        )}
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
      ) : (
        mail &&
        (onSite ? (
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
        ))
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
  canAddress,
  trigger,
  open,
  onOpenChange,
}: {
  readonly agent: Agent;
  readonly watch: Watch | null;
  readonly apps: readonly ConnectedApp[];
  readonly canAddress: boolean;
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
        <WatchForm
          agent={agent}
          watch={watch}
          apps={apps}
          canAddress={canAddress}
          onDone={() => onOpenChange(false)}
        />
      )}
    </Popover>
  );
}

const DAY = 24 * 60 * 60_000;

function dayStart(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** When a dated watch ends: "Until today at 6:00 pm", "Until Monday at 9:00", "Until Dec 20 at 9:00". */
function untilWords(
  at: string,
  now: number,
  language: Language,
  s: AppsStrings,
  a: AgentsStrings,
): string | null {
  const instant = new Date(at).getTime();
  if (Number.isNaN(instant)) return null;
  const days = Math.round((dayStart(instant) - dayStart(now)) / DAY);
  const time = clock(instant, language);
  if (days === 0) return s.watchUntil(a.whenToday(time));
  if (days === 1) return s.watchUntil(a.whenTomorrow(time));
  const day = new Intl.DateTimeFormat(
    language,
    days > 1 && days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' },
  ).format(instant);
  return s.watchUntilDay(day, time);
}

/** How long a watch lasts, for its line; nothing for one that runs until it is stopped. */
function lifeWords(
  watch: Watch,
  now: number,
  language: Language,
  s: AppsStrings,
  a: AgentsStrings,
): string | null {
  const life = watch.life;
  if (life === null || life.kind === 'always') return null;
  if (life.kind === 'once') return s.watchOnce;
  if (life.kind === 'when') return s.watchUntilWhen(life.condition);
  return untilWords(life.at, now, language, s, a);
}

/**
 * The second line: switched off, how often, when it last looked (to the second while the row is
 * on screen) or changed, its quiet hours and how long it lasts.
 */
function howWords(
  watch: Watch,
  now: number,
  language: Language,
  s: AppsStrings,
  a: AgentsStrings,
): string[] {
  const parts: string[] = [];
  if (!watch.active && watch.stopped === null) parts.push(s.watchPaused);
  if (watch.stopped !== null) parts.push(s.watchStopped);
  parts.push(s.watchPace(watch.everySeconds));
  const looked = watch.lastLookAt;
  if (watch.active) {
    if (looked === null) parts.push(s.watchNotLooked);
    else {
      const ago = Math.max(0, Math.round((now - looked) / 1000));
      parts.push(
        ago < 60 ? s.watchLookedAgo(ago) : s.watchLookedAt(whenWords(looked, now, language, a)),
      );
    }
  }
  if (watch.changedAt !== null && watch.kind !== 'app') {
    parts.push(s.watchChangedAt(whenWords(watch.changedAt, now, language, a)));
  }
  if (watch.quiet !== null) {
    parts.push(
      s.watchQuietWords(clockOf(watch.quiet.from, language), clockOf(watch.quiet.to, language)),
    );
  }
  const life = lifeWords(watch, now, language, s, a);
  if (life !== null) parts.push(life);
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
function lookWords(look: WatchLook, s: AppsStrings, site: boolean, mail: boolean): string {
  switch (look.outcome) {
    case 'first':
      return mail ? s.lookFirst(look.found) : s.lookFirstRead;
    case 'nothingNew':
      return mail ? s.lookNothing(look.looks) : s.lookSame(look.looks);
    case 'woke':
      if (mail) return s.lookWoke(look.found);
      return look.detail !== null && look.detail !== ''
        ? s.lookWokeLine(look.detail)
        : s.lookWokeItems(look.found);
    case 'held':
      return look.held === 'waiting'
        ? s.lookHeldWaiting
        : look.held === 'running'
          ? s.lookHeldRunning
          : s.lookHeldWindow;
    case 'ceiling':
      return mail ? s.lookCeiling(look.found) : s.lookCeilingLine;
    case 'quiet':
      return s.lookQuiet;
    case 'paused':
      return s.lookPaused;
    case 'stopped':
      return s.lookStopped;
    case 'ended':
      return s.lookEnded;
    default:
      switch (look.reason) {
        case 'lapsed':
          return s.lookLapsed;
        case 'noLister':
          return site ? s.lookNoFeed : s.lookNoLister;
        case 'unreachable':
          return mail ? s.lookUnreachable : s.lookSiteDown;
        case 'appGone':
          return s.lookAppGone;
        case 'signedOut':
          return s.lookSignedOut;
        case 'blocked':
          return s.lookBlocked;
        case 'gone':
          return s.lookGone;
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
  const mail = watchShape(watch) === 'mail';
  return (
    <ol className="ag-watch-log" aria-label={s.watchLog}>
      {looks.list.map((look) => (
        <li key={look.id} data-outcome={look.outcome}>
          <span className="ag-watch-log-at">
            {look.looks > 1 ? clockRange(look.at, look.until, language) : clock(look.at, language)}
          </span>
          <span className="ag-watch-log-what">{lookWords(look, s, site, mail)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Why a watch stopped looking on its own, and what to do. */
function stoppedWords(watch: Watch, agent: Agent, s: AppsStrings): string {
  switch (watch.stopped?.reason) {
    case 'signedOut':
      return s.watchStoppedSignedOut(agent.name);
    case 'blocked':
      return s.watchStoppedBlocked;
    case 'gone':
      return s.watchStoppedGone;
    default:
      return s.watchStoppedFailing;
  }
}

/** Why a watch ended, for its line. */
function endedWords(watch: Watch, s: AppsStrings): string[] {
  const ended = watch.ended;
  if (ended === null) return [];
  const by =
    ended.by === 'date'
      ? s.watchEndedDate
      : ended.by === 'agent'
        ? s.watchEndedAgent
        : s.watchEnded;
  return ended.reason === '' ? [by] : [by, ended.reason];
}

/** Watches whose log is open: kept while the window lives, so a row keeps it open. */
const logsOpen = new Set<string>();

function WatchRow({
  agent,
  watch,
  apps,
  canAddress,
}: {
  readonly agent: Agent;
  readonly watch: Watch;
  readonly apps: readonly ConnectedApp[];
  readonly canAddress: boolean;
}) {
  const s = useStrings(appsStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const [editing, setEditing] = useState(false);
  const [logOpen, setLogOpen] = useState(() => logsOpen.has(watch.id));
  const row = useRef<HTMLLIElement>(null);
  const state = watchState(watch);
  // "Looked 8 s ago" and "Changed 3 min ago" move only while the row is on screen and the
  // window is visible; an ended watch says nothing that moves.
  const now = useSecondsOnScreen(row, state !== 'ended');
  const all = useApps();
  const app = all.apps.find((entry) => entry.id === watch.appId);
  const shape = watchShape(watch);
  const toggleLog = (): void => {
    if (logOpen) logsOpen.delete(watch.id);
    else logsOpen.add(watch.id);
    setLogOpen(!logOpen);
  };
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
  const turnOn = (): void =>
    void host.call('agents.setWatchActive', { id: watch.id, active: true }).catch(fail);
  const openPage = (): void => void host.call('agents.openWatchPage', { id: watch.id }).catch(fail);
  const line =
    state === 'ended'
      ? endedWords(watch, s)
      : [
          ...(app === undefined || shape !== 'mail' ? [] : [app.name]),
          ...howWords(watch, now, language, s, a),
          ...(shape === 'mail' ? [s.watchPerHourWords(watch.perHour)] : []),
          ...(undocumentedFeed(app) ? s.watchSiteFeed(app?.name ?? '').split(' · ') : []),
        ];
  const signIn =
    state === 'stopped' &&
    watch.stopped?.reason === 'signedOut' &&
    watch.target !== null &&
    watch.target.kind !== 'app';
  return (
    <li
      ref={row}
      className="ag-watch"
      data-watch={watch.id}
      data-kind={shape}
      data-state={state}
      data-active={watch.active ? '' : undefined}
    >
      <div className="ag-watch-head">
        <span className="ag-tile ag-watch-glyph" data-size="20" aria-hidden="true">
          <Icon name={watchGlyph(watch)} size={14} />
        </span>
        <div className="ag-routine-text">
          <span className="ag-routine-name ag-watch-said" title={watch.instruction}>
            {watch.name}
          </span>
          <span className="ag-routine-when-words">
            <Parts parts={line} />
          </span>
          {state === 'stopped' && (
            <span className="ag-watch-stopped" role="status">
              {stoppedWords(watch, agent, s)}
            </span>
          )}
          {watch.actsFreely && state !== 'ended' && (
            <span className="ag-watch-acts">{s.watchActsWords}</span>
          )}
          {(state === 'stopped' || state === 'ended') && (
            <span className="ag-watch-actions">
              {signIn && (
                <Button size={24} icon="log-in" onClick={openPage} data-action="open-watch-page">
                  {s.watchOpenPage}
                </Button>
              )}
              <Button
                size={24}
                icon={state === 'ended' ? 'rotate-ccw' : 'power'}
                onClick={turnOn}
                data-action={state === 'ended' ? 'start-watch-again' : 'turn-watch-on'}
              >
                {state === 'ended' ? s.watchStartAgain : s.watchTurnOn}
              </Button>
            </span>
          )}
        </div>
        <div className="ag-watch-controls">
          {(state === 'on' || state === 'off') && (
            <Switch
              label={watch.active ? s.watchPause : s.watchResume}
              checked={watch.active}
              onCheckedChange={(active) =>
                void host.call('agents.setWatchActive', { id: watch.id, active }).catch(fail)
              }
            />
          )}
          <IconButton
            label={s.watchLog}
            icon="history"
            size={24}
            aria-pressed={logOpen}
            onClick={toggleLog}
            data-action="watch-log"
          />
          <WatchEditor
            agent={agent}
            watch={watch}
            apps={apps}
            canAddress={canAddress}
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
      {logOpen && <WatchLog watch={watch} site={app?.transport.kind === 'site'} />}
    </li>
  );
}

export function WatchesSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(appsStrings);
  const watches = useWatches(agent.id);
  const apps = useApps();
  const [creating, setCreating] = useState(false);
  const usable = agent.tools.apps ? apps.apps.filter((app) => watchable(app, agent.id)) : [];
  // An address is read with the agent's own browser profile (its sign-ins): only while it may
  // use its browser.
  const canAddress = agent.tools.browser;
  const canMake = usable.length > 0 || canAddress;
  const none = watches.phase === 'ready' && watches.list.length === 0;
  return (
    <SettingsCard label={s.watches}>
      <div className="ag-detail-block">
        {watches.phase === 'error' && <p className="ag-detail-note">{watches.error}</p>}
        {watches.list.length > 0 && (
          <ul className="ag-routines">
            {watches.list.map((watch) => (
              <WatchRow
                key={watch.id}
                agent={agent}
                watch={watch}
                apps={usable}
                canAddress={canAddress}
              />
            ))}
          </ul>
        )}
        {none && (
          <p className="ag-detail-note" data-empty="watches">
            {agent.tools.browser ? s.watchEmpty(agent.name) : s.watchNone}
          </p>
        )}
        {canMake ? (
          <div className="ag-detail-start">
            <WatchEditor
              agent={agent}
              watch={null}
              apps={usable}
              canAddress={canAddress}
              open={creating}
              onOpenChange={setCreating}
              trigger={
                <Button size={28} icon="plus" className="ag-slot-action" data-action="new-watch">
                  {s.watchAdd}
                </Button>
              }
            />
          </div>
        ) : (
          apps.phase === 'ready' && (
            <>
              <p className="ag-detail-note">{s.watchNeedsApp}</p>
              <div className="ag-detail-start">
                <Button size={28} icon="settings" onClick={() => openSettings('apps')}>
                  {s.watchOpenApps}
                </Button>
              </div>
            </>
          )
        )}
      </div>
    </SettingsCard>
  );
}
