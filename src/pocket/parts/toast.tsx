import { createStore, useStore } from '../../renderer/lib/store';
import { Icon } from '../../renderer/ui/Icon';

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

/** For a `catch`: the reason, in the words it came with. */
export function sayWhy(error: unknown): undefined {
  say(error instanceof Error ? error.message : String(error), 'error');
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
