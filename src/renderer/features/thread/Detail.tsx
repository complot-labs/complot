/**
 * What a work row opens to: the command and its output, the diff of an edit,
 * the path, query or address of a read, search or fetch, or the raw input and
 * output of a tool the thread knows nothing more about.
 */
import { memo, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pathInFolder, sameFolder } from '../../../shared/paths';
import type { ToolDetail } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { CopyButton } from '../../ui/CopyButton';
import { MiddleTruncate } from '../../ui/Row';
import { type AnsiSpan, parseAnsi, stripAnsi, tailLines } from './ansi';
import { useThread } from './context';
import { type DiffLine, parsePatch } from './diff';
import { formatDuration, MINUS } from './format';
import { asFileRef } from './markdown/paths';
import { threadStrings } from './strings';

/** A time under this says nothing: "Took 0.0 s". */
const TOOK_MIN_MS = 100;
/** Lines of output drawn before the person asks for all of it. */
const TAIL = 200;
/** Closer to the end than this, the output keeps following its last line. */
const STICK = 8;

function ansiClass(span: AnsiSpan): string {
  let name = span.fg === null ? '' : `ansi-${span.fg}`;
  if (span.bold) name += ' ansi-bold';
  if (span.dim) name += ' ansi-dim';
  if (span.underline) name += ' ansi-underline';
  return name.trim();
}

/** Terminal output with its colors, as spans of text. */
export const AnsiText = memo(function AnsiText({ text }: { readonly text: string }) {
  const spans = useMemo(() => parseAnsi(text), [text]);
  return spans.map((span, index) => {
    const name = ansiClass(span);
    if (name === '') return span.text;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: spans of one output have no identity but their position
      <span key={index} className={name}>
        {span.text}
      </span>
    );
  });
});

/** A path that opens the file, when the caller can open files. */
/**
 * A path as the thread writes it: from its working folder when it is under it, the whole
 * path on hover; any other whole, cut in its middle by the kit when it does not fit.
 */
export function PathText({ path }: { readonly path: string }) {
  const { cwd } = useThread();
  const inside = pathInFolder(path, cwd ?? null);
  if (inside !== null) return <span title={path}>{inside}</span>;
  return <MiddleTruncate text={path} keep={18} />;
}

export function FileLink({ path }: { readonly path: string }) {
  const { actions } = useThread();
  const open = actions.onOpenFile;
  if (open === undefined) return <PathText path={path} />;
  const ref = asFileRef(path) ?? { path, line: null, column: null };
  return (
    <a
      className="th-file"
      href={`#${path}`}
      onClick={(event) => {
        event.preventDefault();
        open(ref);
      }}
    >
      <PathText path={path} />
    </a>
  );
}

function WebLink({ url }: { readonly url: string }) {
  const { actions } = useThread();
  const open = actions.onOpenLink;
  if (open === undefined || !/^https?:\/\//i.test(url)) return <span>{url}</span>;
  return (
    <a
      className="th-file"
      href={url}
      onClick={(event) => {
        event.preventDefault();
        open(url);
      }}
    >
      {url}
    </a>
  );
}

export interface CommandDetailProps {
  readonly detail: Extract<ToolDetail, { type: 'command' }>;
  /** The item the command belongs to: needed to fetch output that was cut. */
  readonly itemId?: string;
  readonly running?: boolean;
  readonly durationMs?: number | null;
  /** The command was asked about, or refused: it did not run, so there is no output to speak of. */
  readonly asked?: boolean;
}

/** A command in a well: the line that was run, then what it printed, in the terminal's colors. */
export const CommandDetail = memo(function CommandDetail({
  detail,
  itemId,
  running = false,
  durationMs = null,
  asked = false,
}: CommandDetailProps) {
  const s = useStrings(threadStrings);
  const { actions, cwd = null } = useThread();
  // Where it ran, unless it is the thread's own folder; under it, written from it.
  const where =
    detail.cwd === null || sameFolder(detail.cwd, cwd)
      ? null
      : (pathInFolder(detail.cwd, cwd) ?? detail.cwd);
  const [whole, setWhole] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const output = whole ?? detail.output;
  const tail = useMemo(
    () => (all ? { text: output, hidden: 0 } : tailLines(output, TAIL)),
    [output, all],
  );
  const cut = detail.truncated && whole === null;
  const canLoad = cut && actions.loadOutput !== undefined && itemId !== undefined;

  const scroller = useRef<HTMLDivElement>(null);
  const view = useRef({ stick: true, height: 0, grew: false });
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the drawn output changes
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const state = view.current;
    if (state.grew) {
      // Earlier lines arrived above: what was being read stays where it was.
      element.scrollTop += element.scrollHeight - state.height;
      state.grew = false;
    } else if (state.stick) {
      // A terminal reads from the bottom: the newest output is in view.
      element.scrollTop = element.scrollHeight;
    }
    state.height = element.scrollHeight;
  }, [tail.text]);

  const showAll = (): void => {
    view.current.grew = true;
    if (!canLoad || actions.loadOutput === undefined || itemId === undefined) {
      setAll(true);
      return;
    }
    setLoading(true);
    actions
      .loadOutput(itemId)
      .then((text) => {
        if (text !== null) setWhole(text);
        setAll(true);
      })
      .catch(() => setAll(true))
      .finally(() => setLoading(false));
  };

  const took = durationMs !== null && !asked && durationMs >= TOOK_MIN_MS ? durationMs : null;
  const note = tail.hidden > 0 ? s.earlierLines(tail.hidden) : cut ? s.earlierOutputCut : null;
  const empty = output.trim() === '';

  return (
    <>
      <div className="th-well">
        {/* The line that was run stays put; only what it printed scrolls. */}
        <div className="th-well-command">
          <div className="th-command">{detail.command}</div>
        </div>
        {!(empty && (running || asked)) && (
          <div
            ref={scroller}
            className="th-well-scroll"
            onScroll={(event) => {
              const element = event.currentTarget;
              view.current.stick =
                element.scrollHeight - element.scrollTop - element.clientHeight < STICK;
            }}
          >
            {/* Where the earlier lines would be: found by scrolling up to them. */}
            {note !== null && (
              <div className="th-well-note">
                <span>{note}</span>
                {(tail.hidden > 0 || canLoad) && (
                  <button type="button" disabled={loading} onClick={showAll}>
                    {s.showAllOutput}
                  </button>
                )}
              </div>
            )}
            {empty ? <span className="ansi-dim">{s.noOutput}</span> : <AnsiText text={tail.text} />}
          </div>
        )}
        <div className="th-well-tools">
          <CopyButton
            text={() => (empty ? detail.command : stripAnsi(output))}
            label={empty ? s.copyCommand : s.copyOutput}
            size={24}
            tooltipSide="top"
          />
        </div>
      </div>
      {(where !== null || took !== null) && (
        <div className="th-detail-line">
          {where !== null && <span>{s.inFolder(where)}</span>}
          {took !== null && <span>{s.tookTime(formatDuration(took))}</span>}
          {detail.exitCode !== null && detail.exitCode !== 0 && (
            <span>{s.exitCode(detail.exitCode)}</span>
          )}
        </div>
      )}
    </>
  );
});

const SIGN: Readonly<Record<DiffLine['type'], string>> = { add: '+', del: MINUS, ctx: ' ' };

function marked(line: DiffLine): ReactNode {
  if (line.marks.length === 0) return line.text;
  const out: ReactNode[] = [];
  let from = 0;
  for (const [start, end] of line.marks) {
    if (start > from) out.push(line.text.slice(from, start));
    out.push(<mark key={start}>{line.text.slice(start, end)}</mark>);
    from = end;
  }
  if (from < line.text.length) out.push(line.text.slice(from));
  return out;
}

/** A compact unified diff: line numbers, tints, and the words that changed. */
export const DiffView = memo(function DiffView({ patch }: { readonly patch: string }) {
  const hunks = useMemo(() => parsePatch(patch), [patch]);
  return (
    <div className="th-well">
      <div className="th-well-scroll" data-flush="">
        <div className="th-diff">
          {hunks.map((hunk, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: hunks of one patch do not move
            <div key={at} className="th-diff-part">
              {(at > 0 || hunk.context !== '') && (
                <div className="th-diff-hunk">{hunk.context}</div>
              )}
              {hunk.lines.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines of one patch do not move
                <div key={index} className="th-diff-line" data-type={line.type}>
                  <span>{line.oldNo ?? ''}</span>
                  <span>{line.newNo ?? ''}</span>
                  <span>{SIGN[line.type]}</span>
                  <span>{marked(line)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

function pretty(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return text;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return text;
  }
}

/** A tool the thread has no special view for: what went in and what came out, formatted. */
export const GenericDetail = memo(function GenericDetail({
  detail,
}: {
  readonly detail: Extract<ToolDetail, { type: 'generic' }>;
}) {
  const s = useStrings(threadStrings);
  const input = useMemo(() => pretty(detail.input), [detail.input]);
  const output = useMemo(
    () => (detail.output === null ? null : pretty(detail.output)),
    [detail.output],
  );
  if (input.trim() === '' && (output === null || output.trim() === '')) return null;
  return (
    <div className="th-well">
      <div className="th-well-scroll" data-wrap="">
        {input.trim() !== '' && (
          <>
            {output !== null && <span className="th-well-label">{s.input}</span>}
            {input}
          </>
        )}
        {output !== null && output.trim() !== '' && (
          <>
            <span className="th-well-label">{s.output}</span>
            <AnsiText text={output} />
          </>
        )}
      </div>
      <div className="th-well-tools">
        <CopyButton
          text={output === null ? input : stripAnsi(output)}
          size={24}
          tooltipSide="top"
        />
      </div>
    </div>
  );
});

/** A value longer than this, or of more lines, is folded until it is opened. */
const FIELD_FOLD_CHARS = 280;
const FIELD_FOLD_LINES = 4;

function FieldLine({ label, value }: { readonly label: string; readonly value: string }) {
  const s = useStrings(threadStrings);
  const [open, setOpen] = useState(false);
  const long = value.length > FIELD_FOLD_CHARS || value.split('\n').length > FIELD_FOLD_LINES;
  // A line that is one web address is a link: the page it concerns, one click away.
  if (/^https?:\/\/\S+$/i.test(value)) {
    return (
      <div className="th-field">
        {label !== '' && <dt>{label}</dt>}
        <dd>
          <WebLink url={value} />
        </dd>
      </div>
    );
  }
  return (
    <div className="th-field">
      {label !== '' && <dt>{label}</dt>}
      <dd>
        <span className="th-field-value" data-folded={long && !open ? '' : undefined}>
          {value}
        </span>
        {long && (
          <button type="button" className="th-field-toggle" onClick={() => setOpen(!open)}>
            {open ? s.showLess : s.showMore}
          </button>
        )}
      </dd>
    </div>
  );
}

/**
 * What an action will be given, one labelled line per argument ("To",
 * "Subject", "Body"): read as words, never as code.
 */
export function FieldsDetail({
  detail,
}: {
  readonly detail: Extract<ToolDetail, { type: 'fields' }>;
}) {
  const s = useStrings(threadStrings);
  if (detail.fields.length === 0) return null;
  return (
    <dl className="th-fields">
      {detail.fields.map((field) => (
        <FieldLine key={field.label} label={field.label} value={field.value} />
      ))}
      {detail.hidden > 0 && (
        <div className="th-field">
          <dd className="th-field-more">{s.moreFields(detail.hidden)}</dd>
        </div>
      )}
    </dl>
  );
}

export interface ToolDetailViewProps {
  readonly detail: ToolDetail;
  readonly itemId?: string;
  readonly running?: boolean;
  readonly durationMs?: number | null;
  /** The action was asked about, or refused: it did not happen. */
  readonly asked?: boolean;
}

/** The detail of one action, by what kind of action it is. */
export function ToolDetailView({
  detail,
  itemId,
  running,
  durationMs,
  asked = false,
}: ToolDetailViewProps) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  switch (detail.type) {
    case 'command':
      return (
        <CommandDetail
          detail={detail}
          {...(itemId === undefined ? {} : { itemId })}
          {...(running === undefined ? {} : { running })}
          durationMs={durationMs ?? null}
          asked={asked}
        />
      );
    case 'edit': {
      const open = actions.onOpenEdit;
      const shown = detail.patch !== null && detail.patch.trim() !== '';
      const canOpen = open !== undefined && itemId !== undefined;
      return (
        <>
          {shown && <DiffView patch={detail.patch ?? ''} />}
          {/* Under a diff the step's own row already names the file: the line says what to do. */}
          {(!shown || canOpen) && (
            <div className="th-detail-line">
              {!shown && (
                <>
                  <FileLink path={detail.path} />
                  <span>{s.noPatch}</span>
                </>
              )}
              {canOpen && (
                <button type="button" onClick={() => open?.(itemId, detail.path)}>
                  {s.openInChanges}
                </button>
              )}
            </div>
          )}
        </>
      );
    }
    case 'read':
      return (
        <div className="th-detail-line">
          <FileLink path={detail.path} />
          {durationMs !== null && durationMs !== undefined && durationMs >= 1000 && (
            <span>{s.tookTime(formatDuration(durationMs))}</span>
          )}
        </div>
      );
    case 'search':
      return (
        <div className="th-detail-line">
          <code className="th-inline-code">{detail.query}</code>
          {detail.matches !== null && <span>{s.matches(detail.matches)}</span>}
        </div>
      );
    case 'fetch':
      return (
        <div className="th-detail-line">
          <WebLink url={detail.url} />
          {durationMs !== null && durationMs !== undefined && durationMs >= 1000 && (
            <span>{s.tookTime(formatDuration(durationMs))}</span>
          )}
        </div>
      );
    case 'generic':
      return <GenericDetail detail={detail} />;
    case 'fields':
      return <FieldsDetail detail={detail} />;
  }
}
