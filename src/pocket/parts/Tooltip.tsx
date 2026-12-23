/**
 * What explains a control when a pointer rests on it. A finger does not rest: on a phone a control
 * says what it is by itself, and this draws it and nothing else. The build puts this module in the
 * place of `renderer/ui/Tooltip.tsx`, and with it goes the largest part of the kit's weight.
 */
import type { ReactElement } from 'react';
import type { TooltipProps } from '../../renderer/ui/Tooltip';

export type { Align, Side, TooltipProps } from '../../renderer/ui/Tooltip';

export function Tooltip({ children }: TooltipProps): ReactElement {
  return children;
}
