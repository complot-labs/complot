import { type CopyName, copyName } from './place';
import { useCodeData } from './state';

/** The name of the thread's own copy of its project; null when it works in a folder the person knows. */
export function useCopyName(threadId: string): CopyName | null {
  const data = useCodeData();
  return copyName(data.workspaces.get(threadId), data.projects);
}
