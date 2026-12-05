import { useStrings } from '../../lib/i18n';
import { codeStrings } from './strings';

export function CodeSidebar() {
  const s = useStrings(codeStrings);
  return (
    <nav aria-label={s.threads} className="flex min-h-0 flex-1 flex-col gap-4 p-8">
      <h2 className="px-8 text-meta text-ink-3">{s.threads}</h2>
    </nav>
  );
}
