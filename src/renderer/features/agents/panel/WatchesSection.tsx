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
import {
  cloneElement,
  type FormEvent,
  type ReactElement,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { Agent, ConnectedApp, Watch, WatchLook } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import type { SiteRule } from '../../../../shared/browser';
import type { Language } from '../../../../shared/i18n';
import { CONDITION_LIMIT, REASON_LIMIT } from '../../../../shared/routine-life';
import {
  type AddressPart,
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
import { Dialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem } from '../../../ui/Menu';
import { Select } from '../../../ui/Select';
import { Stepper } from '../../../ui/Stepper';
import { Switch } from '../../../ui/Switch';
import { Textarea } from '../../../ui/Textarea';
import { openSettings } from '../../settings/dialog-store';
import { fail, messageOf } from '../actions';
import { useApps } from '../apps';
import { type AppsStrings, appsStrings } from '../catalog/strings';
import { clock, clockRange, whenWords } from '../format';
import { useLevel } from '../level';
import { listedSiteOf, showComputer, siteOf } from '../sites';
import { type AgentsStrings, agentsStrings } from '../strings';
import { profileOf } from '../tabs';
import {
  useSecondsOnScreen,
  useWatches,
  useWatchLooks,
  type WatchShape,
  watchGlyph,
  watchShape,
  watchState,
} from '../watches';
import { deniedOrigins, partOption, stopAction, watchUrl } from './watch-stops';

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

/** How often a watch may look: from every second up to once a day, for every kind. */
const PACES = [
  1, 5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400,
] as const;

function pacesFor(watch: Pick<Watch, 'target'> | null): readonly number[] {
  const floor = WATCH_FLOOR[paceOf(watch?.target ?? null)];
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
  /** The person picked the test: left as it opens, a list wakes the agent on a new item alone. */
  readonly testChosen: boolean;
  readonly words: string;
  readonly value: string;
  readonly instruction: string;
  readonly everySeconds: number;
  readonly quietOn: boolean;
  readonly from: string;
  readonly to: string;
  /** A limit on how often it wakes the agent; off by default (every change is told). */
  readonly limitOn: boolean;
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
    testChosen: false,
    instruction: watch?.instruction ?? '',
    everySeconds: watch?.everySeconds ?? (shape === 'mail' ? 60 : 300),
    quietOn: watch?.quiet != null,
    from: watch?.quiet?.from ?? '22:00',
    to: watch?.quiet?.to ?? '07:00',
    limitOn: watch?.perHour != null,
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

/** Where a form's address stands: not read yet, being read, read (its parts), or not readable. */
type PartsRead =
  | { readonly phase: 'idle' }
  | { readonly phase: 'reading'; readonly url: string }
  | { readonly phase: 'read'; readonly url: string; readonly parts: readonly AddressPart[] }
  | { readonly phase: 'failed'; readonly url: string; readonly detail: string };

/** What an existing watch follows, in a few words (the edit form names it, it cannot change). */
function followsWords(watch: Watch, apps: readonly ConnectedApp[], s: AppsStrings): string {
  const target = watch.target;
  const app = apps.find((entry) => entry.id === watch.appId)?.name ?? watch.name;
  switch (watchShape(watch)) {
    case 'mail':
      return `${s.watchKindMail} · ${app}`;
    case 'tool':
      return target?.kind === 'app' && target.tool !== null
        ? `${s.watchKindTool} · ${app} · ${target.tool}`
        : `${s.watchKindTool} · ${app}`;
    case 'page': {
      const url = target !== null && target.kind === 'page' ? target.url : '';
      return `${s.watchKindPage} · ${siteOfUrl(url)}`;
    }
    default: {
      // The address itself is its own field below; the part it reads is said in words.
      const part = target !== null && target.kind === 'address' ? target.part : null;
      return part === null || part === ''
        ? s.watchKindAddress
        : `${s.watchKindAddress} · ${part.split('.').join(' › ')}`;
    }
  }
}

function siteOfUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    return url;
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
  const [parts, setParts] = useState<PartsRead>({ phase: 'idle' });
  const change = (part: Partial<Draft>): void => {
    setDraft((before) => ({ ...before, ...part }));
    setProblem(null);
  };
  const shape = draft.shape;
  const mail = shape === 'mail';
  const chosen = apps.find((app) => app.id === draft.appId);
  // In an agent's browser, sending and deleting always ask: there is no switch to say otherwise.
  const onSite = chosen !== undefined && siteOf(chosen) !== null;
  const paces = pacesFor(watch);
  // At the level that asks nothing, a wake acts without asking whatever the watch says.
  const free = useLevel(agent) === 'free';

  const refuse = (message: string, field: string): void => {
    setProblem(message);
    document.getElementById(`${ids}${field}`)?.focus();
  };

  // A new address is read once, as the watch would read it: what it offers is picked from a list.
  const readParts = (): void => {
    const url = draft.url.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return;
    if (parts.phase !== 'idle' && parts.url === url) return;
    setParts({ phase: 'reading', url });
    change({ part: '' });
    host.call('agents.readAddress', { agentId: agent.id, url }).then(
      (found) =>
        setParts((now) =>
          now.phase === 'reading' && now.url === url ? { phase: 'read', url, parts: found } : now,
        ),
      (error: unknown) =>
        setParts((now) =>
          now.phase === 'reading' && now.url === url
            ? { phase: 'failed', url, detail: messageOf(error) }
            : now,
        ),
    );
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
    const test = mail || (draft.test === 'changes' && !draft.testChosen) ? null : testOf(draft);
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
              ? { appId: draft.appId, everySeconds: draft.everySeconds }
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
            perHour: draft.limitOn ? draft.perHour : null,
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
              perHour: draft.limitOn ? draft.perHour : null,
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
  const partOptions =
    parts.phase === 'read' ? parts.parts.map((offered) => partOption(offered, s.watchPartAll)) : [];
  return (
    <form className="ag-form" onSubmit={submit} data-form="watch" data-shape={shape} noValidate>
      {/* The fields scroll inside the dialog; its foot, with Save, stays in sight. */}
      <div className="ag-form-fields">
        {/* What it follows: the kind, then where. An existing watch names it; it cannot change. */}
        {watch !== null ? (
          <div className="ag-field">
            <span>{s.watchKind}</span>
            <span className="ag-watch-follows">{followsWords(watch, apps, s)}</span>
          </div>
        ) : (
          <div className="ag-field">
            <span id={`${ids}kind`}>{s.watchKind}</span>
            {kinds.length > 1 ? (
              <Select
                size={28}
                labelledBy={`${ids}kind`}
                value={shape}
                onValueChange={(value) =>
                  change({ shape: value, everySeconds: value === 'mail' ? 60 : 300 })
                }
                options={kinds}
              />
            ) : (
              <span className="ag-watch-follows">{kinds[0]?.label}</span>
            )}
            {/* A page and an app's tool are chosen by the agent, which reads them first. */}
            <span className="ag-watch-kinds-more" data-note="kinds">
              {s.watchKindsMore(agent.name)}
            </span>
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
        {shape === 'address' && (
          <div className="ag-field">
            <label htmlFor={`${ids}url`}>{s.watchAddress}</label>
            <div className="ag-watch-read">
              <Input
                id={`${ids}url`}
                size={28}
                type="url"
                value={draft.url}
                placeholder={s.watchAddressHint}
                data-field="url"
                onChange={(event) => change({ url: event.currentTarget.value })}
                onBlur={watch === null ? readParts : undefined}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && watch === null) {
                    event.preventDefault();
                    readParts();
                  }
                }}
              />
              {watch === null && (
                <Button
                  size={28}
                  onClick={readParts}
                  loading={parts.phase === 'reading'}
                  data-action="read-address"
                >
                  {s.watchPartRead}
                </Button>
              )}
            </div>
            {parts.phase === 'failed' && (
              <span className="ag-watch-hint" data-warn="" role="status">
                {s.watchPartFailed(parts.detail)}
              </span>
            )}
          </div>
        )}
        {watch === null && parts.phase === 'read' && partOptions.length > 1 && (
          <div className="ag-field">
            <span id={`${ids}part`}>{s.watchPart}</span>
            <Select
              size={28}
              labelledBy={`${ids}part`}
              value={draft.part}
              onValueChange={(part) => change({ part })}
              options={partOptions}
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
        {/* When to wake the agent, then what it does. */}
        {!mail && (
          <div className="ag-field">
            <span id={`${ids}wake`}>{s.watchWake(agent.name)}</span>
            <Select
              size={28}
              labelledBy={`${ids}wake`}
              value={draft.test}
              onValueChange={(test) => change({ test, testChosen: true })}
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
          <span>{mail ? s.watchInstruction : s.watchThen}</span>
          <Textarea
            id={`${ids}do`}
            rows={mail ? 3 : 2}
            maxHeight="9rem"
            value={draft.instruction}
            placeholder={mail ? s.watchInstructionHint : s.watchThenHint}
            onChange={(event) => change({ instruction: event.currentTarget.value })}
          />
        </label>
        {/* How often the app looks, said plainly; a limit only when the person wants one. */}
        <div className="ag-field">
          <span id={`${ids}every`}>{s.watchEvery}</span>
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
          <span className="ag-watch-hint" data-note="pace" role="status">
            {mail
              ? s.watchLooksMail(draft.everySeconds, agent.name)
              : s.watchLooksLine(draft.everySeconds, agent.name)}
          </span>
        </div>
        <div className="ag-field">
          <div className="ag-watch-switch">
            <span id={`${ids}limit`}>{s.watchLimit}</span>
            <Switch
              labelledBy={`${ids}limit`}
              checked={draft.limitOn}
              onCheckedChange={(limitOn) => change({ limitOn })}
            />
          </div>
          {draft.limitOn ? (
            <span className="ag-routine-every">
              <span id={`${ids}hour`}>{s.watchPerHour(agent.name)}</span>
              <Stepper
                value={draft.perHour}
                min={1}
                max={3600}
                unit={s.watchPerHourUnit}
                labelledBy={`${ids}hour`}
                onValueChange={(perHour) => change({ perHour })}
              />
            </span>
          ) : (
            <span className="ag-watch-hint">{s.watchNoLimit}</span>
          )}
        </div>
        {/* Why, and until when. */}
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
          <p className="ag-form-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={36} onClick={onDone}>
          {s.watchCancel}
        </Button>
        <Button type="submit" size={36} variant="primary" loading={busy} data-action="save-watch">
          {s.watchSave}
        </Button>
      </div>
    </form>
  );
}

/**
 * The form in a dialog of the kit's: it keeps to the window at any size, clear of the title bar,
 * its fields scroll and Cancel and Save stay in sight.
 */
export function WatchEditor({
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
  /** Left out: something else opens it (the card's one Add). */
  readonly trigger?: ReactElement<Record<string, unknown>>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const s = useStrings(appsStrings);
  const a = useStrings(agentsStrings);
  return (
    <>
      {trigger !== undefined && cloneElement(trigger, { onClick: () => onOpenChange(true) })}
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={watch === null ? a.addWhenHappens : s.watchEdit}
        size="md"
        className="ag-watch-dialog"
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
      </Dialog>
    </>
  );
}

const DAY = 24 * 60 * 60_000;

function dayStart(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** When a dated watch ends: "Until today at 6:00 pm", "Until Monday at 9:00", "Until December 20 at 9:00". */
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
  // A day and a month are written whole, in both languages (words 11).
  const day = new Intl.DateTimeFormat(
    language,
    days > 1 && days < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric' },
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

/** When it wakes the agent, as the person would say it: "When it changes", "When mail arrives". */
function wakeWords(watch: Watch, s: AppsStrings): string {
  if (watchShape(watch) === 'mail') return s.watchWhenMail;
  const test = watch.test;
  switch (test.kind) {
    case 'appears':
      return s.watchWhenAppears(test.text);
    case 'disappears':
      return s.watchWhenDisappears(test.text);
    case 'above':
      return s.watchWhenAbove(String(test.value));
    case 'below':
      return s.watchWhenBelow(String(test.value));
    case 'gains':
      return s.watchWhenGains;
    default:
      return s.watchWhenChanges;
  }
}

/**
 * Its one grey line, in the same order in every row and state: when it wakes the agent, how often it checks, when it
 * last checked (to the second while the row is on screen), and how long it lasts (or why it
 * ended). Whether it is on is the switch's to say; why it failed is the warning line's.
 */
function howWords(
  watch: Watch,
  now: number,
  language: Language,
  s: AppsStrings,
  a: AgentsStrings,
): string[] {
  const parts: string[] = [
    wakeWords(watch, s),
    s.watchPace(watch.everySeconds),
    ...(watch.perHour === null ? [] : [s.watchAtMost(watch.perHour)]),
  ];
  const checked = watch.lastLookAt;
  if (checked === null) parts.push(s.watchNotLooked);
  else {
    const ago = Math.max(0, Math.round((now - checked) / 1000));
    parts.push(
      ago < 60 ? s.watchLookedAgo(ago) : s.watchLookedAt(whenWords(checked, now, language, a)),
    );
  }
  if (watch.ended !== null) parts.push(...endedWords(watch, s));
  else {
    const life = lifeWords(watch, now, language, s, a);
    if (life !== null) parts.push(life);
  }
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

/** One entry of the log: what the check found and did, naming the agent it woke. */
function lookWords(
  look: WatchLook,
  s: AppsStrings,
  site: boolean,
  mail: boolean,
  agent: string,
): string {
  switch (look.outcome) {
    case 'first':
      return mail ? s.lookFirst(look.found) : s.lookFirstRead;
    case 'nothingNew':
      return mail ? s.lookNothing(look.looks) : s.lookSame(look.looks);
    case 'woke':
      if (mail) return s.lookWoke(agent, look.found);
      return look.detail !== null && look.detail !== ''
        ? s.lookWokeLine(agent, look.detail)
        : s.lookWokeItems(agent, look.found);
    case 'held':
      switch (look.held) {
        case 'waiting':
          return s.lookHeldWaiting;
        case 'running':
          return s.lookHeldRunning;
        case 'limit':
          return s.lookHeldLimit;
        case 'signIn':
          return s.lookHeldSignIn;
        default:
          return s.lookHeldWindow;
      }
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
        case 'turn':
          return s.lookTurnFailed(agent);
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

/** One minute is one time: a span of checks inside a minute reads as that minute. */
function spanWords(look: WatchLook, language: Language): string {
  if (look.looks <= 1) return clock(look.at, language);
  const minute = (at: number) => Math.floor(at / 60_000);
  return minute(look.at) === minute(look.until)
    ? clock(look.at, language)
    : clockRange(look.at, look.until, language);
}

function WatchLog({
  watch,
  site,
  agent,
}: {
  readonly watch: Watch;
  readonly site: boolean;
  readonly agent: string;
}) {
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
        <li
          key={look.id}
          data-outcome={look.outcome}
          // Signed out is one state with one word and one ink, here as on its row.
          data-reason={look.reason === 'lapsed' ? 'signedOut' : (look.reason ?? undefined)}
        >
          <span className="ag-watch-log-at">{spanWords(look, language)}</span>
          <span className="ag-watch-log-what">{lookWords(look, s, site, mail, agent)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Why a watch failed and the app turned it off, in a few words. */
function stoppedWords(watch: Watch, agent: string, s: AppsStrings, action: StopAction): string {
  switch (watch.stopped?.reason) {
    case 'turns':
      return s.watchStoppedTurns(agent);
    case 'signedOut':
      return s.watchStoppedSignedOut;
    case 'blocked':
      return action === 'none' ? s.watchStoppedRefused : s.watchStoppedBlocked;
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
  const reason = ended.reason.trim().replace(/(?<!\.)\.$/u, '');
  return reason === '' ? [by] : [by, reason];
}

type StopAction = ReturnType<typeof stopAction>;

/**
 * The agent's site rules, read only for a watch stopped as blocked (`on`): whether the person
 * blocked the site for this agent, which can be undone here, or the site refuses by itself.
 * `null` until read.
 */
function useSiteRules(agentId: string, on: boolean): readonly SiteRule[] | null {
  const [rules, setRules] = useState<readonly SiteRule[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const profile = profileOf(agentId);
    const load = (): void => {
      host.call('browser.siteRules', { profile }).then(
        (list) => {
          if (live) setRules(list);
        },
        // Unread, nothing is offered beside the reason.
        () => undefined,
      );
    };
    load();
    const off = host.on('browser.siteRulesChanged', (changed) => {
      if (changed.profile === profile) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [agentId, on]);
  return on ? rules : null;
}

/** Watches whose log is open: kept while the window lives, so a row keeps it open. */
const logsOpen = new Set<string>();

/**
 * One watch: its kind's glyph, its name, one grey line, and its switch, log, Edit and menu,
 * in the same places whatever its state. A watch the app turned off after failing adds why, in
 * the warning ink, and the one thing that can be done (`stopAction`): signed out, signing in
 * on the agent's computer, which starts it again; blocked for this agent, unblocking the site,
 * which turns it on; gone, removing it; refused by the site itself, that nothing can be done
 * from here. The switch turns it on, or starts an ended one again.
 */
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
  // "Checked 8 s ago" moves only while the row is on screen and the window is visible; an
  // ended watch says nothing that moves.
  const now = useSecondsOnScreen(row, state !== 'ended');
  const all = useApps();
  const app = all.apps.find((entry) => entry.id === watch.appId);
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
  // Signing in happens on the agent's computer: its page opens large, held by the person.
  const signIn = (): void =>
    void host
      .call('agents.openWatchPage', { id: watch.id })
      .then(({ tabId }) => showComputer(agent.id, tabId))
      .catch(fail);
  const line = [
    // A mail watch named after its app is not named twice.
    ...(app === undefined || watchShape(watch) !== 'mail' || app.name === watch.name
      ? []
      : [app.name]),
    ...howWords(watch, now, language, s, a),
    ...(undocumentedFeed(app) ? s.watchSiteFeed(app?.name ?? '').split(' · ') : []),
  ];
  const rules = useSiteRules(agent.id, state === 'stopped' && watch.stopped?.reason === 'blocked');
  const action = state === 'stopped' ? stopAction(watch, rules) : null;
  // The person blocked the site for this agent: lifted for its whole site, and the watch on.
  const unblock = (): void => {
    const url = watchUrl(watch);
    if (url === null || rules === null) return;
    const profile = profileOf(agent.id);
    void Promise.all(
      deniedOrigins(rules, url).map((origin) =>
        host.call('browser.setSiteRule', { profile, origin, rule: null }),
      ),
    )
      .then(() => host.call('agents.setWatchActive', { id: watch.id, active: true }))
      .catch(fail);
  };
  return (
    <li
      ref={row}
      className="ag-watch"
      data-watch={watch.id}
      data-kind={watchShape(watch)}
      data-state={state}
      data-active={watch.active ? '' : undefined}
    >
      <div className="ag-watch-head">
        <Icon name={watchGlyph(watch)} size={14} className="ag-watch-glyph" />
        <div className="ag-routine-text">
          <span className="ag-routine-name ag-watch-said" title={watch.instruction}>
            {watch.name}
          </span>
          <span className="ag-routine-when-words">
            <Parts parts={line} />
          </span>
          {state === 'stopped' && (
            <span className="ag-watch-stopped" role="status">
              <span>{stoppedWords(watch, agent.name, s, action)}</span>
              {action === 'signIn' && (
                <Button
                  size={24}
                  icon="log-in"
                  onClick={signIn}
                  aria-label={s.watchSignInLabel(agent.name)}
                  data-action="sign-in-watch"
                >
                  {s.watchSignIn}
                </Button>
              )}
              {action === 'unblock' && (
                <Button
                  size={24}
                  icon="lock-open"
                  onClick={unblock}
                  aria-label={s.watchUnblockLabel(agent.name)}
                  data-action="unblock-watch"
                >
                  {s.watchUnblock}
                </Button>
              )}
              {action === 'remove' && (
                <Button
                  size={24}
                  icon="trash"
                  onClick={remove}
                  aria-label={s.watchRemoveLabel(watch.name)}
                  data-action="remove-gone-watch"
                >
                  {s.watchRemove}
                </Button>
              )}
              {action === 'none' && (
                <span className="ag-watch-stopped-none">{s.watchNothingToDo}</span>
              )}
            </span>
          )}
          {watch.actsFreely && state !== 'ended' && (
            <span className="ag-watch-acts">{s.watchActsWords}</span>
          )}
        </div>
        <div className="ag-watch-controls">
          <Switch
            label={
              state === 'on'
                ? s.watchPause
                : state === 'ended'
                  ? s.watchStartAgain
                  : state === 'stopped'
                    ? s.watchTurnOn
                    : s.watchResume
            }
            checked={watch.active}
            onCheckedChange={(active) =>
              void host.call('agents.setWatchActive', { id: watch.id, active }).catch(fail)
            }
          />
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
            trigger={
              <IconButton label={s.watchEdit} icon="pencil" size={24} data-action="edit-watch" />
            }
          />
          <Menu
            side="bottom"
            align="end"
            trigger={
              <IconButton label={s.watchMore} icon="ellipsis" size={24} data-action="watch-menu" />
            }
          >
            <MenuItem icon="trash" tone="danger" onSelect={remove}>
              {s.watchRemove}
            </MenuItem>
          </Menu>
        </div>
      </div>
      {logOpen && (
        <WatchLog watch={watch} site={app?.transport.kind === 'site'} agent={agent.name} />
      )}
    </li>
  );
}

/** The empty state's one line: its quoted example is never broken across two lines. */
export function EmptyLine({ text }: { readonly text: string }) {
  const at = text.search(/[“«]/u);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="ag-nowrap">{text.slice(at)}</span>
    </>
  );
}

/** What a new watch of this agent may follow: its apps that can be watched, and addresses. */
export function useWatchMaking(agent: Agent): {
  readonly usable: readonly ConnectedApp[];
  readonly canAddress: boolean;
  readonly canMake: boolean;
} {
  const apps = useApps();
  const usable = agent.tools.apps ? apps.apps.filter((app) => watchable(app, agent.id)) : [];
  // An address is read with the agent's own browser profile (its sign-ins): only while it may
  // use its browser.
  const canAddress = agent.tools.browser;
  return { usable, canAddress, canMake: usable.length > 0 || canAddress };
}

/**
 * The agent's watches (what it does when something happens), as rows of the "On its own"
 * card, which holds the one Add. With nothing it can watch yet, the one thing to do.
 */
export function WatchRows({
  agent,
  which = 'alive',
}: {
  readonly agent: Agent;
  /** The ones that look, or the ended ones kept a while (the card's closed "Ended" line). */
  readonly which?: 'alive' | 'ended';
}) {
  const s = useStrings(appsStrings);
  const watches = useWatches(agent.id);
  const listed = watches.list.filter((watch) => (watch.ended !== null) === (which === 'ended'));
  const apps = useApps();
  const { usable, canAddress, canMake } = useWatchMaking(agent);
  return (
    <>
      {which === 'alive' && watches.phase === 'error' && (
        <p className="ag-detail-note">{watches.error}</p>
      )}
      {listed.length > 0 && (
        <ul className="ag-routines" data-list="watches" data-which={which}>
          {listed.map((watch) => (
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
      {which === 'alive' && !canMake && apps.phase === 'ready' && (
        <>
          <p className="ag-detail-note">{s.watchNeedsApp}</p>
          <div className="ag-detail-start">
            <Button size={28} icon="settings" onClick={() => openSettings('apps')}>
              {s.watchOpenApps}
            </Button>
          </div>
        </>
      )}
    </>
  );
}
