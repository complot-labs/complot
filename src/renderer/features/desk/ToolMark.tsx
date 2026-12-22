import type { DeskToolId } from '../../../shared/desk';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { Icon } from '../../ui/Icon';

/** What runs in a terminal: the tool by its maker's own mark, a plain shell by the prompt. */
export function ToolMark({ tool }: { readonly tool: DeskToolId | null }) {
  return tool === null ? <Icon name="terminal" size={14} /> : <ProviderMark id={tool} />;
}
