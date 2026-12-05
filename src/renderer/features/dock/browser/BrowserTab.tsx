import type { DockTabProps } from '../kinds';

export default function BrowserTab({ tab }: DockTabProps) {
  return <div className="dock-wait">{tab.id}</div>;
}
