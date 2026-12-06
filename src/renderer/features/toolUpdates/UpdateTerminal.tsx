/** The terminal an update runs in, inside its tool's card. Loaded only when one is shown. */
import { TerminalView } from '../terminal/TerminalView';

export default function UpdateTerminal({ sessionId }: { readonly sessionId: string }) {
  return (
    <div className="tu-terminal">
      <TerminalView sessionId={sessionId} className="tu-view" />
    </div>
  );
}
