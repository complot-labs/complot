import { Component, type ReactNode } from 'react';
import { reportError } from '../../lib/errors';
import { useStrings } from '../../lib/i18n';
import { shellStrings } from './strings';

function RenderFailed() {
  const s = useStrings(shellStrings);
  return <p className="p-16 text-ui text-bad">{s.renderFailed}</p>;
}

/** Logs a render failure and shows one line instead of a blank window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    reportError('render', error);
  }

  override render(): ReactNode {
    return this.state.failed ? <RenderFailed /> : this.props.children;
  }
}
