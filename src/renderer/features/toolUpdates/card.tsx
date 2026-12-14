/**
 * What a tool's Accounts card says about its updates: the version line ("2.3.2 → 2.4.5") with
 * Update right after it, and, once an update was asked for, one line under the row that changes
 * as it goes: waiting (for whom, by name), updating (with the percent the tool reports, when it
 * reports one), updated (the row's head carries the new version), or what went wrong and the one
 * thing to do about it. An install the app cannot update has no button; its version says why on
 * hover.
 *
 * The update runs in the background with no terminal: nothing to watch or answer. After a
 * failure the tool's own command is one line to copy for PowerShell, and the whole of it, what
 * it printed and its exit code sit behind Details.
 */
import { type ReactNode, useEffect, useState } from 'react';
import type { ProviderStatus } from '../../../shared/sessions';
import type { ToolUpdate, UpdateFailure, UpdateHold } from '../../../shared/toolUpdates';
import { useStrings } from '../../lib/i18n';
import {
  Button,
  Collapsible,
  CopyButton,
  Icon,
  IconButton,
  MiddleTruncate,
  Tooltip,
} from '../../ui';
import { WorkingIndicator } from '../motif/indicator/WorkingIndicator';
import { cancelUpdate, dismissUpdate, updateOutput, updateTool, useToolUpdates } from './store';
import { toolUpdatesStrings } from './strings';
import './tool-updates.css';

/** Every action of a tool's card has one shape and one height. */
export const ACTION = 24;

type Words = (typeof toolUpdatesStrings)['en'];

export function useToolUpdate(providerId: string): ToolUpdate | null {
  const state = useToolUpdates();
  if (!state.enabled && !state.tools.some((tool) => tool.phase !== null)) return null;
  return state.tools.find((tool) => tool.providerId === providerId) ?? null;
}

/** The name of the tool an update waits its turn after. */
function useToolName(providerId: string | null): string {
  const state = useToolUpdates();
  return state.tools.find((tool) => tool.providerId === providerId)?.name ?? '';
}

/**
 * The version as the tool writes it, and the newer one when there is one, with Update right
 * after: the action stands by what it acts on, not by the account.
 */
export function ToolVersion({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(toolUpdatesStrings);
  const update = useToolUpdate(provider.id);
  if (update?.available && update.latest !== null) {
    const versions = s.newer(update.installed, update.latest);
    if (!update.updatable && update.phase === null) {
      return (
        <Tooltip label={s.elsewhere} side="top">
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus says why there is no Update, as hover does */}
          <span data-update="" tabIndex={0}>
            {versions}
          </span>
        </Tooltip>
      );
    }
    return (
      <span className="tu-version">
        <span data-update="">{versions}</span>
        <UpdateAction provider={provider} />
      </span>
    );
  }
  return update?.installed ?? provider.version;
}

/** Update, while there is one the app can run and none was asked for. */
function UpdateAction({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(toolUpdatesStrings);
  const update = useToolUpdate(provider.id);
  const [starting, setStarting] = useState(false);
  if (update === null || !update.available || !update.updatable) return null;
  // Once asked for, the line under the row holds the action (Cancel, Try again); an update
  // that went well leaves only a quiet line, so a newer version is offered again.
  if (update.phase !== null && update.phase !== 'done') return null;
  return (
    <Button
      size={ACTION}
      variant="outline"
      loading={starting}
      onClick={() => {
        setStarting(true);
        void updateTool(provider.id)
          .catch(() => undefined)
          .finally(() => setStarting(false));
      }}
    >
      {s.update}
    </Button>
  );
}

/** A thread's title as the wait names it: quoted, and cut when it runs long. */
function titleOf(title: string, s: Words): string {
  const short = title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title;
  return s.quoted(short);
}

/**
 * What an update waits for, by name: the agents, then the threads by their titles; two names at
 * most, then how many more.
 */
function waitLine(hold: UpdateHold, s: Words): string {
  const names = [...hold.agents, ...hold.threads.map((title) => titleOf(title, s))];
  const [first = '', second = ''] = names;
  if (names.length === 1) return s.waitOne(first);
  if (names.length === 2) return s.waitMany(s.both(first, second));
  return s.waitMany(s.more(first, names.length - 1));
}

/** A length of time as the failure says it: seconds, or whole minutes. */
function spanOf(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/** What failed, in words. */
function failureLine(failure: UpdateFailure, s: Words): string {
  switch (failure.kind) {
    case 'exit':
      return s.failed;
    case 'unchanged':
      return s.unchanged;
    case 'start':
      return s.notStarted;
    case 'elevation':
      return s.elevation;
    case 'inUse':
      return s.inUse;
    case 'network':
      return s.network;
    case 'missing':
      return s.missing(failure.program);
    case 'question':
      return s.question;
    case 'timeout':
      return s.timeout(spanOf(failure.afterMs));
  }
}

/** The programs that come with Node.js: what to install is Node.js. */
const WITH_NODE = new Set(['npm', 'npx', 'node']);

/** The one thing to do about it, with its verb. */
function fixLine(failure: UpdateFailure, tool: string, s: Words): string {
  switch (failure.kind) {
    case 'elevation':
      return s.fixElevation;
    case 'inUse':
      return s.fixInUse(tool);
    case 'network':
      return s.fixNetwork;
    case 'missing':
      return WITH_NODE.has(failure.program.toLowerCase())
        ? s.fixNode
        : s.fixMissing(failure.program);
    case 'question':
      return s.fixQuestion;
    case 'timeout':
      return s.fixTimeout;
    case 'exit':
    case 'unchanged':
    case 'start':
      return s.fixOther;
  }
}

/** The exit code, when the failure has one: inside Details. */
function exitCodeOf(failure: UpdateFailure): number | null {
  return 'code' in failure ? failure.code : null;
}

/**
 * A failure that may go another way next time is tried again; one that will not (it needs
 * the person: rights, an answer, a program) is not.
 */
function retries(failure: UpdateFailure): boolean {
  return (
    failure.kind === 'inUse' ||
    failure.kind === 'network' ||
    failure.kind === 'timeout' ||
    failure.kind === 'exit' ||
    failure.kind === 'unchanged'
  );
}

/** The command is offered unless it would fail the same way: its program is not there. */
function offersCommand(failure: UpdateFailure): boolean {
  return failure.kind !== 'missing';
}

/** True while a card shows a failed update: its Try again is the card's one retry. */
export function useUpdateFailed(providerId: string): boolean {
  const update = useToolUpdate(providerId);
  return update?.phase === 'failed';
}

/** Behind Details: the whole command, what it printed (read when opened) and its exit code. */
function Details({
  providerId,
  command,
  code,
}: {
  readonly providerId: string;
  readonly command: string | null;
  readonly code: number | null;
}) {
  const s = useStrings(toolUpdatesStrings);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!open || text !== null) return;
    let live = true;
    updateOutput(providerId)
      .then((output) => {
        if (live) setText(output);
      })
      .catch(() => {
        if (live) setText('');
      });
    return () => {
      live = false;
    };
  }, [open, text, providerId]);
  return (
    <Collapsible className="tu-details" title={s.details} open={open} onOpenChange={setOpen}>
      <div className="tu-details-body">
        {command !== null && <code className="tu-full-command">{command}</code>}
        {text !== null && text !== '' && <pre className="tu-output">{text}</pre>}
        {code !== null && <span className="tu-exit">{s.exitCode(code)}</span>}
      </div>
    </Collapsible>
  );
}

/** Under the row: one line that says how the update goes, and after a failure what to do. */
export function UpdateBlock({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(toolUpdatesStrings);
  const update = useToolUpdate(provider.id);
  const afterName = useToolName(update?.after ?? null);
  if (update === null || update.phase === null) return null;
  const { phase, failure } = update;

  let glyph: ReactNode;
  let line: string;
  let tone: 'ok' | 'bad' | undefined;
  switch (phase) {
    case 'running':
      glyph = <WorkingIndicator size={14} />;
      line = update.progress === null ? s.updating : s.updatingAt(update.progress);
      break;
    case 'waiting':
      glyph = <Icon name="hourglass" size={14} />;
      line = update.hold === null ? s.updating : waitLine(update.hold, s);
      break;
    case 'queued':
      glyph = <Icon name="hourglass" size={14} />;
      line = s.after(afterName);
      break;
    case 'done':
      // The row's head already says the new version: the line only says it went well.
      glyph = <Icon name="circle-check" size={14} />;
      line = s.updated;
      tone = 'ok';
      break;
    case 'failed':
      glyph = <Icon name="triangle-alert" size={14} />;
      line = failure === null ? s.failed : failureLine(failure, s);
      tone = 'bad';
      break;
  }

  const failed = phase === 'failed' ? failure : null;
  const command =
    failed !== null && offersCommand(failed) && update.command !== null ? update.command : null;

  return (
    <section
      className="settings-block tu-block"
      aria-label={s.block(provider.name)}
      data-phase={phase}
    >
      <span className="tu-glyph" data-tone={tone}>
        {glyph}
      </span>
      <div className="tu-line">
        <span className="tu-text" role="status">
          {line}
        </span>
        <span className="settings-inline">
          {(phase === 'waiting' || phase === 'queued') && (
            <Button size={ACTION} variant="outline" onClick={() => cancelUpdate(provider.id)}>
              {s.cancel}
            </Button>
          )}
          {failed !== null && retries(failed) && update.updatable && update.available && (
            <Button
              size={ACTION}
              variant="outline"
              onClick={() => void updateTool(provider.id).catch(() => undefined)}
            >
              {s.retry}
            </Button>
          )}
          {phase === 'failed' && (
            <IconButton
              icon="x"
              size={ACTION}
              label={s.close}
              tooltipSide="top"
              onClick={() => dismissUpdate(provider.id)}
            />
          )}
        </span>
      </div>
      {failed !== null && <p className="tu-fix">{fixLine(failed, provider.name, s)}</p>}
      {command !== null && (
        <div className="tu-hand">
          {/* One line, cut in the middle; the whole of it is copied, and it is in Details. */}
          <MiddleTruncate text={command} keep={24} className="tu-command" />
          <CopyButton text={command} label={s.copyCommand} size={ACTION} tooltipSide="top" />
        </div>
      )}
      {failed !== null && (
        <Details providerId={provider.id} command={update.command} code={exitCodeOf(failed)} />
      )}
    </section>
  );
}
