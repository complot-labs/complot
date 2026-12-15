/**
 * One tool among the tools: its maker's mark, and a dot in the corner when it
 * is not ready. The composer's tool selector (its rail) and the usage popover
 * (its row) choose a tool with it, so both show the same tools the same way.
 */
import './tool-tab.css';
import type { ButtonHTMLAttributes, Ref } from 'react';
import type { ProviderStatus } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { cx } from '../../../ui/cx';
import { Tooltip } from '../../../ui/Tooltip';

const STATE_DOT: Readonly<Record<ProviderStatus['state'], string | undefined>> = {
  ready: undefined,
  signedOut: 'signedOut',
  notInstalled: 'notInstalled',
  unsupported: 'error',
  error: 'error',
  // Being looked at: no mark until it answers.
  checking: undefined,
};

/** The tool's name, and why it is not ready when it is not; its own reason usually starts with its name. */
export function toolLabel(tool: ProviderStatus): string {
  if (tool.reason === null) return tool.name;
  return tool.reason.startsWith(tool.name) ? tool.reason : `${tool.name} · ${tool.reason}`;
}

export interface ToolTabProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'role' | 'type'> {
  readonly tool: ProviderStatus;
  readonly selected: boolean;
  /** Where its name (and reason) opens on hover; left out where the tool is named beside it. */
  readonly tipSide?: 'left' | 'right' | 'top' | 'bottom';
  readonly ref?: Ref<HTMLButtonElement>;
}

export function ToolTab({ tool, selected, tipSide, className, ref, ...rest }: ToolTabProps) {
  const tab = (
    <button
      {...rest}
      ref={ref}
      type="button"
      role="tab"
      className={cx('tool-tab', className)}
      aria-selected={selected}
      aria-label={tool.name}
      data-provider={tool.id}
      data-state={STATE_DOT[tool.state]}
    >
      <ProviderMark id={tool.id} size={14} />
    </button>
  );
  return tipSide === undefined ? (
    tab
  ) : (
    <Tooltip side={tipSide} label={toolLabel(tool)}>
      {tab}
    </Tooltip>
  );
}
