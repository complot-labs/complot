import type { DockTabProps } from '../kinds';

export default function TerminalTab({ tab }: DockTabProps) {
  return <div className="dock-wait">{tab.id}</div>;
}
