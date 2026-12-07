/**
 * What a tool's Accounts card says about its updates: the version line ("2.3.2 → 2.4.5") with
 * Update right after it, and, once an update ran, its terminal under the row with what came of
 * it. An install the app cannot update has no button; its version says why on hover.
 *
 * The update runs in the card: it is where the person pressed Update and where the version is
 * read again, and a terminal there can be watched and answered (a tool's updater may ask
 * something) without leaving Settings.
 */
import { lazy, Suspense, useState } from 'react';
import type { ProviderStatus } from '../../../shared/sessions';
import type { ToolUpdate } from '../../../shared/toolUpdates';
import { useStrings } from '../../lib/i18n';
import { Button, CopyButton, Tooltip } from '../../ui';
import { dismissUpdate, updateTool, useToolUpdates } from './store';
import { toolUpdatesStrings } from './strings';
import './tool-updates.css';

const UpdateTerminal = lazy(() => import('./UpdateTerminal'));

/** Every action of a tool's card has one shape and one height. */
export const ACTION = 24;

export function useToolUpdate(providerId: string): ToolUpdate | null {
  const state = useToolUpdates();
  if (!state.enabled && !state.tools.some((tool) => tool.terminalId !== null)) return null;
  return state.tools.find((tool) => tool.providerId === providerId) ?? null;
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
    if (!update.updatable && update.terminalId === null) {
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

/** Update, while there is one the app can run. */
function UpdateAction({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(toolUpdatesStrings);
  const update = useToolUpdate(provider.id);
  const [starting, setStarting] = useState(false);
  if (update === null || !update.available || !update.updatable) return null;
  // While one runs, or after one, the block under the row holds the action (Try again).
  if (update.running || update.terminalId !== null || update.failure !== null) return null;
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

/** What failed and what to do, in words; the detail (exit code, error) goes on hover. */
function failureText(
  update: ToolUpdate,
  s: (typeof toolUpdatesStrings)['en'],
): { line: string; detail: string | null } | null {
  const failure = update.failure;
  if (failure === null) return null;
  switch (failure.kind) {
    case 'exit':
      return { line: s.failed, detail: failure.code === null ? null : s.exitCode(failure.code) };
    case 'unchanged':
      return { line: s.unchanged, detail: null };
    case 'start':
      return { line: s.notStarted, detail: failure.message };
  }
}

/** True while a card shows a failed update: its Try again is the card's one retry. */
export function useUpdateFailed(providerId: string): boolean {
  const update = useToolUpdate(providerId);
  return update !== null && !update.running && update.failure !== null;
}

/** Under the row: the update's terminal and what came of it. */
export function UpdateBlock({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(toolUpdatesStrings);
  const update = useToolUpdate(provider.id);
  if (update === null) return null;

  const failed = failureText(update, s);
  if (update.terminalId === null && !update.running && failed === null) return null;

  let line: string;
  let tone: 'bad' | undefined;
  const detail = update.running ? null : (failed?.detail ?? null);
  if (update.running) line = s.updating;
  else if (failed !== null) {
    line = failed.line;
    tone = 'bad';
  } else line = s.updated;
  // After a failure, the exact line the app ran, to run by hand.
  const byHand = !update.running && failed !== null ? update.command : null;

  return (
    <section className="settings-block tu-block" aria-label={s.terminal(provider.name)}>
      <div className="tu-head">
        {detail !== null ? (
          <Tooltip label={detail} side="right">
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows why, as hover does */}
            <span className="settings-note" data-tone={tone} role="status" tabIndex={0}>
              {line}
            </span>
          </Tooltip>
        ) : (
          <span className="settings-note" data-tone={tone} role="status">
            {line}
          </span>
        )}
        {!update.running && (
          <span className="settings-inline">
            {failed !== null && update.updatable && update.available && (
              <Button
                size={ACTION}
                variant="outline"
                onClick={() => void updateTool(provider.id).catch(() => undefined)}
              >
                {s.retry}
              </Button>
            )}
            <Button size={ACTION} variant="outline" onClick={() => dismissUpdate(provider.id)}>
              {s.close}
            </Button>
          </span>
        )}
      </div>
      {byHand !== null && (
        <div className="tu-hand">
          <span className="settings-quiet">{s.byHand}</span>
          <Tooltip label={byHand} side="top">
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows the whole line, as hover does */}
            <code className="tu-command" tabIndex={0}>
              {byHand}
            </code>
          </Tooltip>
          <CopyButton text={byHand} label={s.copyCommand} size={24} tooltipSide="top" />
        </div>
      )}
      {update.terminalId !== null && (
        <Suspense fallback={<div className="tu-terminal" />}>
          <UpdateTerminal sessionId={update.terminalId} />
        </Suspense>
      )}
    </section>
  );
}
