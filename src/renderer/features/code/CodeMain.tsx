import { useStrings } from '../../lib/i18n';
import { EmptyState } from '../../ui/EmptyState';
import { codeStrings } from './strings';

export function CodeMain() {
  const s = useStrings(codeStrings);
  return <EmptyState icon="message-square" line={s.noThreads} />;
}
