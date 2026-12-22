import { useStrings } from '../../../lib/i18n';
import { StateMark } from '../../../ui/StateMark';
import { Tooltip } from '../../../ui/Tooltip';
import { titleOf } from '../derive';
import { codeStrings } from '../strings';
import { goNext, upNext } from './actions';
import { markOf } from './model';
import { useBoard } from './store';
import { boardStrings } from './strings';

/**
 * Above the message box, once the person answered what this thread asked and another one waits:
 * where the key goes next. Nothing at all the rest of the time.
 */
export function NextChip({ answered }: { readonly answered: boolean }) {
  const s = useStrings(boardStrings);
  const c = useStrings(codeStrings);
  useBoard();
  const next = answered ? upNext() : null;
  if (next === null) return null;
  return (
    <Tooltip label={s.next} shortcut="code.next" side="top">
      <button
        type="button"
        className="th-agents-chip code-next"
        data-chip="own"
        data-control="next"
        onClick={goNext}
      >
        <StateMark state={next.need === null ? 'needs' : markOf(next.need)} size={14} />
        <span className="code-next-word">{s.nextShort}</span>
        <span className="ui-label">{titleOf(next.thread, next.workspace, c.newThread)}</span>
      </button>
    </Tooltip>
  );
}
