import type { DockTabProps } from '../kinds';

export default function FilesTab({ tab }: DockTabProps) {
  return <div className="dock-wait">{tab.id}</div>;
}
