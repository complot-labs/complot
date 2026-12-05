import type { RendererErrorReport } from '../../shared/bridge';
import { bridge } from './bridge';

export function reportError(kind: RendererErrorReport['kind'], error: unknown): void {
  const report: RendererErrorReport =
    error instanceof Error
      ? { kind, message: error.message, ...(error.stack ? { stack: error.stack } : {}) }
      : { kind, message: String(error) };
  bridge.log.reportError(report);
}

/** Forwards uncaught errors and rejections to main's log. */
export function installErrorReporting(): void {
  window.addEventListener('error', (event) => reportError('error', event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) =>
    reportError('unhandledrejection', event.reason),
  );
}
