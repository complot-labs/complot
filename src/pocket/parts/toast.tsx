import { currentStrings } from '../../renderer/lib/i18n';
import { createStore, useStore } from '../../renderer/lib/store';
import { Icon } from '../../renderer/ui/Icon';
import { pocketStrings } from '../strings';

interface Said {
  readonly text: string;
  readonly tone: 'ok' | 'error';
}

const said = createStore<Said | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

/** One line at the top for a moment: it was done, or why it was not. */
export function say(text: string, tone: Said['tone'] = 'ok'): void {
  said.set({ text, tone });
  clearTimeout(timer);
  timer = setTimeout(() => said.set(null), tone === 'ok' ? 2200 : 5000);
}

/** What the door refuses in its own name is said in the page's language. */
function refusal(error: unknown): string | null {
  const s = currentStrings(pocketStrings);
  switch ((error as { code?: unknown } | null)?.code) {
    case 'pocket.not_known':
      return s.notKnownYet;
    case 'pocket.unrestricted':
      return s.onlyThere;
    case 'pocket.taken':
      return s.heldThere;
    case 'pocket.bad_address':
      return s.notAnAddress;
    default:
      return null;
  }
}

/** For a `catch`: the reason, in the words it came with where it is not the door's own. */
export function sayWhy(error: unknown): undefined {
  say(refusal(error) ?? (error instanceof Error ? error.message : String(error)), 'error');
  return undefined;
}

export function Toast() {
  const now = useStore(said);
  if (now === null) return null;
  return (
    <button
      type="button"
      key={now.text}
      className="pk-toast"
      data-tone={now.tone}
      onClick={() => said.set(null)}
    >
      <Icon name={now.tone === 'ok' ? 'circle-check' : 'circle-alert'} size={16} />
      <span role={now.tone === 'ok' ? 'status' : 'alert'}>{now.text}</span>
    </button>
  );
}
