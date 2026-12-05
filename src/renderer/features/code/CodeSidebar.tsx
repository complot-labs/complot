import { useStrings } from '../../lib/i18n';
import { EmptyState } from '../../ui/EmptyState';
import { GroupLabel } from '../../ui/GroupLabel';
import { codeStrings } from './strings';

export function CodeSidebar() {
  const s = useStrings(codeStrings);
  return (
    <nav aria-label={s.threads} className="flex min-h-0 flex-1 flex-col p-8">
      <GroupLabel>{s.threads}</GroupLabel>
      <EmptyState size="sm" line={s.noThreads} />
    </nav>
  );
}
