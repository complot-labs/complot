/**
 * What a tool's Accounts card says about its updates: the version line ("2.3.2 → 2.4.5") with
 * Update right after it, and, once an update was asked for, one line under the row that changes
 * as it goes, in the same words as the row at the foot of the left column: waiting (for whom,
 * by name), updating (a bar with no amount, then filling with the percent the tool reports), up
 * to date (the row's head carries the new version), or what went wrong, the one thing to do
 * about it, and buttons. An install the app cannot update has no button; its version says why
 * on hover.
 *
 * The update runs in the background with no terminal: nothing to watch or answer. The tool's
 * own command, what it printed and its exit code are only behind Details, a quiet inset; the
 * face offers to copy the command where running it by hand is the fix.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ProviderStatus } from '../../../shared/sessions';
import { majorOf, type NewMajor, type ToolUpdate } from '../../../shared/toolUpdates';
import { useStrings } from '../../lib/i18n';
import { MOTION } from '../../styles/motion';
import { Button, Collapsible, confirm, copyText, Icon, IconButton, Tooltip } from '../../ui';
import { UpdateBar } from './bar';
import {
  cancelUpdate,
  dismissUpdate,
  updateMajor,
  updateOutput,
  updateTool,
  useToolUpdates,
} from './store';
import { toolUpdatesStrings } from './strings';
import { byHand, exitCodeOf, failureLine, fixLine, putBackWords, retries, waitLine } from './words';
import './tool-updates.css';

/** Every action of a tool's card has one shape and one height. */
export const ACTION = 24;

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
        {command !== null && <span className="tu-full-command">{command}</span>}
        {text !== null && text !== '' && <pre className="tu-output">{text}</pre>}
        {code !== null && <span className="tu-exit">{s.exitCode(code)}</span>}
      </div>
    </Collapsible>
  );
}

/** Copies the tool's own command: the glyph turns into a check for a moment, nothing else. */
function CopyCommand({ command }: { readonly command: string }) {
  const s = useStrings(toolUpdatesStrings);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      size={ACTION}
      variant="outline"
      icon={copied ? 'check' : 'copy'}
      data-copied={copied ? '' : undefined}
      onClick={() => {
        void copyText(command).then((done) => {
          if (!done) return;
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), MOTION.copyConfirm);
        });
      }}
    >
      {s.copyCommand}
    </Button>
  );
}

/**
 * Under the row: one line that says how the update goes, with a bar while it runs; after a
 * failure, what to do and its buttons.
 */
export function UpdateBlock({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(toolUpdatesStrings);
  const update = useToolUpdate(provider.id);
  const afterName = useToolName(update?.after ?? null);
  if (update === null) return null;
  if (update.phase === null) {
    return update.major === null ? null : (
      <MajorBlock provider={provider} major={update.major} installed={update.installed} />
    );
  }
  const { phase, failure } = update;

  let glyph: ReactNode = null;
  let line: string;
  let tone: 'ok' | 'bad' | undefined;
  switch (phase) {
    case 'running':
      line = s.updating;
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
  // A failed move to a newer major: its own words about the old version, and no Try again (the
  // newer major's Update comes back once this is closed).
  const back =
    failed !== null && update.putBack !== null
      ? putBackWords(update.putBack, provider.name, s)
      : null;
  const retry =
    back === null && failed !== null && retries(failed) && update.updatable && update.available;
  const command =
    back !== null ? back.command : failed !== null && byHand(failed) ? update.command : null;

  return (
    <section
      className="settings-block tu-block"
      aria-label={s.block(provider.name)}
      data-phase={phase}
    >
      {glyph !== null && (
        <span className="tu-glyph" data-tone={tone}>
          {glyph}
        </span>
      )}
      <div className="tu-line">
        <span className="tu-text" role="status">
          {line}
        </span>
        {phase === 'running' && update.progress !== null && (
          <span className="tu-amount">{s.percent(update.progress)}</span>
        )}
        <span className="settings-inline">
          {(phase === 'waiting' || phase === 'queued') && (
            <Button size={ACTION} variant="outline" onClick={() => cancelUpdate(provider.id)}>
              {s.cancel}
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
      {phase === 'running' && (
        <UpdateBar progress={update.progress} label={s.block(provider.name)} />
      )}
      {failed !== null && (update.said !== null || exitCodeOf(failed) !== null) && (
        <p className="tu-said">
          {[
            update.said === null ? null : s.quoted(update.said),
            exitCodeOf(failed) === null ? null : s.exitCode(exitCodeOf(failed) ?? 0),
          ]
            .filter((part) => part !== null)
            .join(' · ')}
        </p>
      )}
      {back !== null && <p className="tu-fix">{back.line}</p>}
      {failed !== null && (
        <p className="tu-fix">{back?.fix ?? fixLine(failed, provider.name, s)}</p>
      )}
      {(retry || command !== null) && (
        <div className="tu-actions">
          {retry && (
            <Button
              size={ACTION}
              variant="outline"
              onClick={() => void updateTool(provider.id).catch(() => undefined)}
            >
              {s.retry}
            </Button>
          )}
          {command !== null && <CopyCommand command={command} />}
        </div>
      )}
      {failed !== null && (
        <Details providerId={provider.id} command={update.command} code={exitCodeOf(failed)} />
      )}
    </section>
  );
}

/**
 * A newer major: that it is out and what its first start does to the tool's data. Not checked with
 * Complot: it says so, and the maker's command is there to copy. Checked, with steps the app
 * knows: Update, and before anything runs a confirmation that says the data is converted, the
 * conversations stay, and it cannot be taken back (OpenCode 1 does not open what OpenCode 2 saves).
 */
function MajorBlock({
  provider,
  major,
  installed,
}: {
  readonly provider: ProviderStatus;
  readonly major: NewMajor;
  readonly installed: string;
}) {
  const s = useStrings(toolUpdatesStrings);
  const [starting, setStarting] = useState(false);
  const number = String(majorOf(major.version) ?? major.version);
  const from = String(majorOf(installed) ?? installed);
  const move = async () => {
    const yes = await confirm({
      title: s.majorAsk(provider.name, major.version),
      body: s.majorAskBody(provider.name, from, number),
      confirmLabel: s.update,
      warn: true,
    });
    if (!yes) return;
    setStarting(true);
    await updateMajor(provider.id).catch(() => undefined);
    setStarting(false);
  };
  return (
    <section
      className="settings-block tu-block"
      aria-label={s.majorBlock(provider.name)}
      data-phase="major"
    >
      <div className="tu-line">
        <span className="tu-text" role="status">
          {major.checked ? s.majorReady(provider.name, number) : s.majorOut(provider.name, number)}
        </span>
      </div>
      {major.convertsData && <p className="tu-fix">{s.majorData(provider.name, number)}</p>}
      {major.updatable ? (
        <div className="tu-actions">
          <Button size={ACTION} variant="outline" loading={starting} onClick={() => void move()}>
            {s.update}
          </Button>
        </div>
      ) : (
        major.command !== null && (
          <div className="tu-actions">
            <CopyCommand command={major.command} />
          </div>
        )
      )}
    </section>
  );
}
