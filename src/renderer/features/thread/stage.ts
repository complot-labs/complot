/**
 * What a timeline tells the stage it plays on. The stage owns the dock (the
 * floating pieces above the message pill), and the plan a running turn works
 * through is known only from the items the timeline holds: the timeline
 * reports it here and the stage draws the chip. A timeline outside a stage
 * reports to nobody.
 */
import { createContext, useContext } from 'react';
import type { TaskProgress } from './tasks';

export interface StageLink {
  /** The plan under way in the thread on this stage; `null` when there is none. */
  readonly reportTasks: (progress: TaskProgress | null) => void;
}

export const StageContext = createContext<StageLink | null>(null);

export function useStage(): StageLink | null {
  return useContext(StageContext);
}
