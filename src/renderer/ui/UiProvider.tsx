import { CSPProvider } from '@base-ui/react/csp-provider';
import { Tooltip } from '@base-ui/react/tooltip';
import type { ReactNode } from 'react';
import { MOTION } from '../styles/motion';
import { CommandPalette } from './CommandPalette';
import { ConfirmHost } from './ConfirmDialog';
import { ToastViewport } from './Toast';

/**
 * Mounted once around the app. It gives every tooltip the shared timing (the
 * first waits 500 ms, the next ones in the same toolbar are instant), keeps
 * the kit inside the content security policy (no injected style elements),
 * and hosts the three app-wide surfaces: toasts, the confirm dialog and the
 * command palette.
 */
export function UiProvider({ children }: { readonly children: ReactNode }) {
  return (
    <CSPProvider disableStyleElements>
      <Tooltip.Provider delay={MOTION.tipDelay} timeout={MOTION.tipGroupWindow} closeDelay={0}>
        {children}
        <ToastViewport />
        <ConfirmHost />
        <CommandPalette />
      </Tooltip.Provider>
    </CSPProvider>
  );
}
