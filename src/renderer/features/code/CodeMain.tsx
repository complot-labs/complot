import { useStrings } from '../../lib/i18n';
import { codeStrings } from './strings';

export function CodeMain() {
  const s = useStrings(codeStrings);
  return (
    <div className="flex flex-1 items-center justify-center p-24">
      <p className="text-ui text-ink-3">{s.noThreads}</p>
    </div>
  );
}
