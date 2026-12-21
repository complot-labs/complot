import { memo, useState } from 'react';
import type { MessageCheck } from '../../../../shared/checks-message/message';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { checksStrings } from './strings';
import './checks.css';

/** Lines of each output shown before the rest is folded; the output starts at its first error. */
const SHOWN = 4;

function NoteCheck({ check }: { readonly check: MessageCheck }) {
  const s = useStrings(checksStrings);
  const [open, setOpen] = useState(false);
  const lines = check.output === '' ? [] : check.output.split('\n');
  const folded = lines.length - SHOWN;
  const meta =
    check.slowMinutes !== null
      ? s.statusSlow
      : check.exitCode !== null
        ? s.exitCode(check.exitCode)
        : s.statusFailed;
  return (
    <div className="checks-note-check">
      <span className="th-selection-head">
        <span className="checks-note-name">{check.name}</span>
        <span className="th-selection-lines">{meta}</span>
      </span>
      {lines.length === 0 ? (
        <span className="checks-note-empty">{s.noOutput}</span>
      ) : (
        <span className="th-selection-quote checks-note-output" data-open={open ? '' : undefined}>
          {(open ? lines : lines.slice(0, SHOWN)).map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one output never move
            <span key={index}>{line === '' ? ' ' : line}</span>
          ))}
        </span>
      )}
      {folded > 0 && (
        <button
          type="button"
          className="checks-note-more"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} />
          {open ? s.fewerLines : s.moreLines(folded)}
        </button>
      )}
    </div>
  );
}

/**
 * The failed checks a person's message carries ("Send to agent"), drawn as a card in the look
 * of a sent note: what failed in plain words, each check by its own name with its exit code,
 * the first lines of its output in the fixed face and the rest behind one press. The message's
 * text, which is what the tool got, stays the copy.
 */
export const ChecksNote = memo(function ChecksNote({
  checks,
}: {
  readonly checks: readonly MessageCheck[];
}) {
  const s = useStrings(checksStrings);
  const slow = checks.every((check) => check.slowMinutes !== null);
  return (
    <div className="th-selection checks-note">
      <span className="th-selection-head checks-note-title">
        <Icon name={slow ? 'hourglass' : 'circle-x'} size={14} />
        {slow ? s.slow(checks.length) : s.failed(checks.length)}
      </span>
      {checks.map((check) => (
        // One message never names the same command of the same check twice.
        <NoteCheck key={`${check.name}\n${check.command}`} check={check} />
      ))}
    </div>
  );
});
