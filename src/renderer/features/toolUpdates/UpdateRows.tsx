/**
 * The coding tools' updates at the foot of the left column, above Settings: one container that
 * paints, one row per tool parted by a line. A row names the tool (its mark and name) and says,
 * under it in the second ink, the one thing to know now: the versions with Update, what it
 * waits for with Cancel, that it updates (a bar, then the percent), that it is up to date (then
 * it leaves), or what failed with Show, which opens its card in Settings › Accounts. The close
 * glyph, on hover and on focus, puts a row away until the next start. Past four rows the list
 * scrolls inside the container. No command and nothing monospace in a row.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { majorOf } from '../../../shared/toolUpdates';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { useStrings } from '../../lib/i18n';
import { Button, GroupLabel, Icon, IconButton, ScrollArea, Tooltip } from '../../ui';
import { openSettings } from '../settings/dialog-store';
import { UpdateBar } from './bar';
import { offered, type UpdateRow } from './rows';
import {
  cancelUpdate,
  closeRow,
  setRowsInSight,
  updateEach,
  updateTool,
  useUpdateRows,
} from './store';
import { toolUpdatesStrings } from './strings';
import { failureLine, waitLine } from './words';
import './tool-updates.css';

/** The rows' actions: the same small pill as the Accounts card. */
const ACTION = 24;

/** The shell says whether the left column, where the rows are, is in sight. */
export function useRowsInSight(open: boolean): void {
  useEffect(() => {
    setRowsInSight(open);
  }, [open]);
  useEffect(() => () => setRowsInSight(false), []);
}

export function ToolUpdateRows() {
  const s = useStrings(toolUpdatesStrings);
  const rows = useUpdateRows();
  const [asking, setAsking] = useState(false);
  if (rows.length === 0) return null;
  const runnable = offered(rows);
  return (
    <section className="tu-rows" aria-label={s.rows}>
      {runnable.length >= 2 && (
        <GroupLabel
          className="tu-rows-head"
          trailing={
            <Button
              size={ACTION}
              variant="quiet"
              loading={asking}
              onClick={() => {
                setAsking(true);
                void updateEach(runnable.map((row) => row.providerId)).finally(() =>
                  setAsking(false),
                );
              }}
            >
              {s.updateAll}
            </Button>
          }
        >
          {s.rows}
        </GroupLabel>
      )}
      <ScrollArea className="tu-rows-scroll" fade>
        <ul className="tu-rows-list">
          {rows.map((row) => (
            <RowView key={row.providerId} row={row} />
          ))}
        </ul>
      </ScrollArea>
    </section>
  );
}

/** Text that runs long is cut with an ellipsis; then hover or focus shows the whole of it. */
function Cut({ text }: { readonly text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words are measured again
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = (): void => setCut(element.scrollWidth > element.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);
  return (
    <Tooltip label={text} side="top" disabled={!cut}>
      <span ref={ref} className="tu-row-text" tabIndex={cut ? 0 : undefined}>
        {text}
      </span>
    </Tooltip>
  );
}

function RowView({ row }: { readonly row: UpdateRow }) {
  const s = useStrings(toolUpdatesStrings);
  const [starting, setStarting] = useState(false);
  const { state } = row;
  let glyph: ReactNode = null;
  let line: ReactNode;
  let end: ReactNode = null;
  switch (state.kind) {
    case 'offer':
      line = <Cut text={s.newer(row.installed, row.latest ?? '')} />;
      end = (
        <Button
          size={ACTION}
          variant="outline"
          loading={starting}
          onClick={() => {
            setStarting(true);
            void updateTool(row.providerId)
              .catch(() => undefined)
              .finally(() => setStarting(false));
          }}
        >
          {s.update}
        </Button>
      );
      break;
    case 'waiting':
    case 'queued':
      line = (
        <Cut
          text={
            state.kind === 'queued'
              ? s.after(state.after)
              : state.hold === null
                ? s.updating
                : waitLine(state.hold, s)
          }
        />
      );
      end = (
        <Button size={ACTION} variant="outline" onClick={() => cancelUpdate(row.providerId)}>
          {s.cancel}
        </Button>
      );
      break;
    case 'running':
      line = <span className="tu-row-text">{s.updating}</span>;
      end =
        state.progress === null ? null : (
          <span className="tu-row-amount">{s.percent(state.progress)}</span>
        );
      break;
    case 'done':
      glyph = <Icon name="circle-check" size={14} />;
      line = <span className="tu-row-text">{s.updated}</span>;
      end = <span className="tu-row-amount">{state.version}</span>;
      break;
    case 'major':
      line = (
        <Cut
          text={(state.checked ? s.majorReadyRow : s.majorRow)(
            String(majorOf(state.version) ?? state.version),
          )}
        />
      );
      end = (
        <Button
          size={ACTION}
          variant="outline"
          onClick={() => openSettings('accounts', row.providerId)}
        >
          {s.show}
        </Button>
      );
      break;
    case 'failed':
      glyph = <Icon name="triangle-alert" size={14} />;
      line = <Cut text={state.failure === null ? s.failed : failureLine(state.failure, s)} />;
      end = (
        <Button
          size={ACTION}
          variant="outline"
          onClick={() => openSettings('accounts', row.providerId)}
        >
          {s.show}
        </Button>
      );
      break;
  }
  const closable = state.kind === 'offer' || state.kind === 'failed' || state.kind === 'major';
  return (
    <li className="tu-row" data-state={state.kind}>
      <span className="tu-row-mark">
        <ProviderMark id={row.providerId} size={14} />
      </span>
      <span className="tu-row-name">{row.name}</span>
      {closable && (
        <IconButton
          className="tu-row-close"
          icon="x"
          size={ACTION}
          label={s.close}
          tooltipSide="top"
          onClick={() => closeRow(row)}
        />
      )}
      <span className="tu-row-line" role="status">
        {glyph !== null && <span className="tu-row-glyph">{glyph}</span>}
        {line}
      </span>
      {end !== null && <span className="tu-row-end">{end}</span>}
      {state.kind === 'running' && (
        <UpdateBar progress={state.progress} label={s.block(row.name)} />
      )}
    </li>
  );
}
