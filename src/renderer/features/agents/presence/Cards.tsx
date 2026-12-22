/**
 * The cards the chief leaves in its conversation, in the request card's
 * language (a mark in a badge, the title, at most two choices): a reply
 * prepared for a mail, the question whether a project goes on, one thing it
 * can do, and a routine another agent suggested. None of them asks to allow
 * anything, so every badge is neutral.
 *
 * A reply is sent only by the person's press on Send, through the app's own
 * send tool; until then it is words on a card.
 */
import { type ReactNode, useState } from 'react';
import {
  CAPABILITIES,
  type Capability,
  lapsedReason,
  type Nudge,
} from '../../../../shared/presence';
import type { Item } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Icon, type IconName } from '../../../ui/Icon';
import { Input } from '../../../ui/Input';
import { Textarea } from '../../../ui/Textarea';
import { openThing } from '../../notify';
import { openSettings } from '../../settings/dialog-store';
import { fail } from '../actions';
import { clock, clockOf, scheduleWords } from '../format';
import { agentOf, BLANK_PRESET, focusDetails, openCreate, selectAgent, useAgents } from '../store';
import { agentsStrings } from '../strings';
import { openAt, useTeam } from '../team';
import { keepDraft, keepNudge, useDraft, useNudge } from './store';
import { presenceStrings } from './strings';
import './presence.css';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

const subjectOf = (item: NoticeItem): string => item.notice.subject?.id ?? '';

/** A card the app leaves in an agent's conversation: a mark, a title, at most two choices. */
export function Card({
  mark,
  title,
  state,
  kind,
  children,
}: {
  readonly mark: IconName;
  readonly title: ReactNode;
  readonly state: string;
  readonly kind: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      className="th-request pr-card"
      data-type="question"
      data-card={kind}
      data-state={state}
    >
      <header className="th-request-head">
        <span className="th-request-mark">
          <Icon name={mark} size={14} />
        </span>
        <span>{title}</span>
      </header>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ replies

/** A reply prepared for a mail: To, Subject and the text; Edit and Send. */
export function DraftCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(presenceStrings);
  const language = useLanguage();
  const draft = useDraft(subjectOf(item));
  const [editing, setEditing] = useState<{ to: string; subject: string; body: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  if (draft === null) return fallback;
  const sending = busy || draft.state === 'sending';
  const send = async (words: { to: string; subject: string; body: string } | null) => {
    setBusy(true);
    try {
      if (words !== null) {
        keepDraft(await host.call('agents.editDraft', { id: draft.id, ...words }));
        setEditing(null);
      }
      keepDraft(await host.call('agents.sendDraft', { id: draft.id }));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const save = async (words: { to: string; subject: string; body: string }) => {
    setBusy(true);
    try {
      keepDraft(await host.call('agents.editDraft', { id: draft.id, ...words }));
      setEditing(null);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const open = draft.state === 'ready' || draft.state === 'failed' || draft.state === 'sending';
  // A lapsed sign-in is said in the screen's language, and the way back is the first choice.
  const lapsed = draft.state === 'failed' && draft.error === lapsedReason(draft.app);
  const reason = lapsed ? s.lapsed(draft.app) : draft.error;
  return (
    <Card mark="mail" title={s.replyTo(draft.to)} state={draft.state} kind="draft">
      {draft.about !== null && (
        <p className="pr-line">
          {draft.sourceItemId === null ? (
            draft.about
          ) : (
            <button
              type="button"
              className="pr-source"
              title={s.original}
              data-action="original"
              onClick={() => openAt(draft.agentId, draft.threadId, draft.sourceItemId)}
            >
              {draft.about}
            </button>
          )}
        </p>
      )}
      {editing === null ? (
        <div className="pr-mail" data-field="mail">
          <div className="pr-field">
            <span className="pr-label">{s.to}</span>
            <span className="pr-value">{draft.to}</span>
          </div>
          {draft.subject !== '' && (
            <div className="pr-field">
              <span className="pr-label">{s.subject}</span>
              <span className="pr-value">{draft.subject}</span>
            </div>
          )}
          <p className="pr-body">{draft.body}</p>
          {/* Where a fact it states comes from, quietly; nothing when it states none. */}
          {draft.source != null && (
            <p className="pr-from" data-field="source">
              {draft.source.kind === 'read'
                ? s.fromRead(draft.source.what)
                : draft.source.by === null
                  ? s.fromAnswer
                  : s.fromAnswerOf(draft.source.by)}
            </p>
          )}
        </div>
      ) : (
        <div className="pr-mail pr-editing" data-field="mail">
          <div className="pr-field">
            <span className="pr-label">{s.to}</span>
            <Input
              size={28}
              value={editing.to}
              aria-label={s.to}
              data-edit="to"
              onChange={(event) => setEditing({ ...editing, to: event.currentTarget.value })}
            />
          </div>
          <div className="pr-field">
            <span className="pr-label">{s.subject}</span>
            <Input
              size={28}
              value={editing.subject}
              aria-label={s.subject}
              data-edit="subject"
              onChange={(event) => setEditing({ ...editing, subject: event.currentTarget.value })}
            />
          </div>
          <Textarea
            className="pr-body-edit"
            value={editing.body}
            aria-label={s.text}
            data-edit="body"
            maxHeight="320px"
            onChange={(event) => setEditing({ ...editing, body: event.currentTarget.value })}
          />
        </div>
      )}
      {draft.state === 'sent' && (
        <p className="pr-state" data-state="sent">
          <Icon name="check" size={14} />
          {s.sent(clock(draft.sentAt ?? draft.updatedAt, language), draft.app)}
        </p>
      )}
      {draft.state === 'failed' && reason !== null && editing === null && (
        <p className="pr-state" data-state="failed">
          {s.notSent(reason)}
        </p>
      )}
      {open && editing === null && (
        <div className="th-request-actions">
          {lapsed ? (
            <Button
              size={28}
              variant="outline"
              data-action="reconnect"
              onClick={() => openSettings('apps')}
            >
              {s.reconnect}
            </Button>
          ) : (
            <Button
              size={28}
              variant="outline"
              disabled={sending}
              data-action="edit"
              onClick={() => setEditing({ to: draft.to, subject: draft.subject, body: draft.body })}
            >
              {s.edit}
            </Button>
          )}
          <Button
            size={28}
            variant="primary"
            loading={sending}
            disabled={sending}
            data-action="send"
            onClick={() => void send(null)}
          >
            {draft.state === 'failed' ? s.sendAgain : s.send}
          </Button>
        </div>
      )}
      {editing !== null && (
        <div className="th-request-actions">
          <Button
            size={28}
            variant="primary"
            loading={busy}
            disabled={busy || editing.to.trim() === '' || editing.body.trim() === ''}
            data-action="save"
            onClick={() => void save(editing)}
          >
            {s.save}
          </Button>
          <Button
            size={28}
            variant="quiet"
            disabled={busy}
            data-action="cancel"
            onClick={() => setEditing(null)}
          >
            {s.cancel}
          </Button>
        </div>
      )}
    </Card>
  );
}

// -------------------------------------------------------------- the nudges

const TIP_MARK: Readonly<Record<Capability, IconName>> = {
  briefing: 'calendar-clock',
  team: 'users',
  apps: 'plug',
  watch: 'eye',
};

/** The small cards under a greeting: a project left aside, or one thing the chief can do. */
export function NudgeCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const nudge = useNudge(subjectOf(item));
  if (nudge === null) return fallback;
  if (nudge.kind === 'tip') return <TipCard nudge={nudge} />;
  if (nudge.kind === 'stillGoing') return <StillGoingCard nudge={nudge} />;
  return <OfferCard nudge={nudge} />;
}

function useAnswer(nudge: Nudge) {
  const [busy, setBusy] = useState<'accept' | 'later' | null>(null);
  const answer = async (choice: 'accept' | 'later', then?: () => void) => {
    setBusy(choice);
    try {
      const next = await host.call('agents.answerNudge', { id: nudge.id, answer: choice });
      keepNudge(next);
      if (next.state === 'accepted') then?.();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };
  return { busy, answer };
}

const DAY = 86_400_000;

function StillGoingCard({ nudge }: { readonly nudge: Nudge }) {
  const s = useStrings(presenceStrings);
  const { busy, answer } = useAnswer(nudge);
  const project = nudge.project;
  if (project === null) return null;
  const days = Math.max(1, Math.round((nudge.createdAt - project.lastAt) / DAY));
  const openIt = () => {
    if (project.threadId !== null) openThing({ kind: 'thread', threadId: project.threadId });
    else openThing({ kind: 'project', projectId: project.id });
  };
  return (
    <Card
      mark="folder-git"
      title={s.stillGoing(project.name)}
      state={nudge.state}
      kind="stillGoing"
    >
      <p className="pr-line">
        {s.untouched(days)} · {s.openThreads(project.open)}
      </p>
      {nudge.state === 'open' || nudge.state === 'failed' ? (
        <div className="th-request-actions">
          <Button
            size={28}
            variant="primary"
            loading={busy === 'accept'}
            disabled={busy !== null}
            data-action="accept"
            onClick={() => void answer('accept', openIt)}
          >
            {s.openIt}
          </Button>
          <Button
            size={28}
            variant="quiet"
            loading={busy === 'later'}
            disabled={busy !== null}
            data-action="later"
            onClick={() => void answer('later')}
          >
            {s.notNow}
          </Button>
        </div>
      ) : (
        <p className="pr-state" data-state={nudge.state}>
          {nudge.state === 'accepted' ? s.opened : s.putOff}
        </p>
      )}
    </Card>
  );
}

/** A routine another agent suggested: Set it up accepts that suggestion, Not now leaves it open. */
function OfferCard({ nudge }: { readonly nudge: Nudge }) {
  const s = useStrings(presenceStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const roster = useAgents();
  const { proposals } = useTeam();
  const { busy, answer } = useAnswer(nudge);
  const offer = nudge.offer;
  if (offer === null) return null;
  const agent = agentOf(roster, offer.agentId);
  // Answered on its own card meanwhile: this one says so, with nothing left to press.
  const suggestion = proposals[offer.proposalId];
  const elsewhere =
    nudge.state !== 'accepted' && nudge.state !== 'later' && suggestion !== undefined
      ? suggestion.state === 'open'
        ? null
        : suggestion.state
      : null;
  const state = elsewhere ?? nudge.state;
  return (
    <Card mark="alarm-clock" title={offer.name} state={state} kind="offer">
      <p className="pr-line">
        {scheduleWords(offer.schedule, language, a)}
        {agent === null ? '' : ` · ${s.offerBy(agent.name)}`}
      </p>
      <p className="pr-line pr-ink">{offer.instruction}</p>
      {state === 'open' || state === 'failed' ? (
        <>
          {state === 'failed' && nudge.error !== null && (
            <p className="pr-state" data-state="failed">
              {s.offerFailed(nudge.error)}
            </p>
          )}
          <div className="th-request-actions">
            <Button
              size={28}
              variant="primary"
              loading={busy === 'accept'}
              disabled={busy !== null}
              data-action="accept"
              onClick={() => void answer('accept')}
            >
              {s.offerDo}
            </Button>
            <Button
              size={28}
              variant="quiet"
              loading={busy === 'later'}
              disabled={busy !== null}
              data-action="later"
              onClick={() => void answer('later')}
            >
              {s.notNow}
            </Button>
          </div>
        </>
      ) : (
        <p className="pr-state" data-state={state}>
          {state === 'accepted' && <Icon name="check" size={14} />}
          {state === 'accepted'
            ? s.offerMade
            : state === 'dismissed'
              ? s.offerDismissed
              : state === 'expired'
                ? s.offerExpired
                : s.notNow}
        </p>
      )}
    </Card>
  );
}

function TipCard({ nudge }: { readonly nudge: Nudge }) {
  const s = useStrings(presenceStrings);
  const language = useLanguage();
  const { busy, answer } = useAnswer(nudge);
  const tip = nudge.tip;
  if (tip === null) return null;
  const { offer } = tip;
  const time = offer.time === null ? '' : clockOf(offer.time, language);
  const words = {
    briefing: { title: s.tipBriefing(time), line: s.tipBriefingLine(time), act: s.tipBriefingDo },
    team: { title: s.tipTeam(offer.subject ?? ''), line: s.tipTeamLine, act: s.tipTeamDo },
    apps: { title: s.tipApps, line: s.tipAppsLine, act: s.tipAppsDo },
    watch: { title: s.tipWatch(offer.subject ?? ''), line: s.tipWatchLine, act: s.tipWatchDo },
  }[offer.capability];
  // What the offer opens, once the host has it as accepted (a briefing is scheduled there).
  const act = () => {
    switch (offer.capability) {
      case 'briefing':
        return;
      case 'team':
        openCreate({
          ...BLANK_PRESET,
          folders: offer.ref === null ? [] : [{ path: offer.ref, projectId: null }],
        });
        return;
      case 'apps':
        openSettings('apps');
        return;
      case 'watch':
        selectAgent(nudge.agentId);
        focusDetails('watches');
        return;
    }
  };
  const seen = tip.marks.filter((mark) => mark.seen).length;
  return (
    <Card mark={TIP_MARK[offer.capability]} title={words.title} state={nudge.state} kind="tip">
      <p className="pr-line">{words.line}</p>
      <ol className="pr-marks" aria-label={s.tipMarks(seen, CAPABILITIES.length)}>
        {tip.marks.map((mark) => (
          <li
            key={mark.capability}
            className="pr-mark"
            data-seen={mark.seen ? '' : undefined}
            data-current={mark.capability === offer.capability ? '' : undefined}
          >
            <Icon name={TIP_MARK[mark.capability]} size={12} />
          </li>
        ))}
      </ol>
      {nudge.state === 'open' || nudge.state === 'failed' ? (
        <>
          {nudge.state === 'failed' && nudge.error !== null && (
            <p className="pr-state" data-state="failed">
              {s.tipFailed(nudge.error)}
            </p>
          )}
          <div className="th-request-actions">
            <Button
              size={28}
              variant="primary"
              loading={busy === 'accept'}
              disabled={busy !== null}
              data-action="accept"
              onClick={() => void answer('accept', act)}
            >
              {words.act}
            </Button>
            <Button
              size={28}
              variant="quiet"
              loading={busy === 'later'}
              disabled={busy !== null}
              data-action="later"
              onClick={() => void answer('later')}
            >
              {s.notNow}
            </Button>
          </div>
        </>
      ) : (
        <p className="pr-state" data-state={nudge.state}>
          {nudge.state === 'accepted'
            ? offer.capability === 'briefing'
              ? s.scheduled
              : s.opened
            : s.notNow}
        </p>
      )}
    </Card>
  );
}
