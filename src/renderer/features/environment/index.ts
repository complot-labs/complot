import { registerHeaderItem } from '../code/workbench';
import { EnvironmentToggle } from './EnvironmentCards';

export { EnvironmentCards, EnvironmentToggle, useEnvironmentShown } from './EnvironmentCards';

let undo: (() => void) | null = null;

/** Puts the Environment's switch in the thread's header, left of the side panel's. Returns the undo. */
export function registerEnvironment(): () => void {
  if (undo !== null) return undo;
  const off = registerHeaderItem({ id: 'environment', order: 200, Component: EnvironmentToggle });
  undo = () => {
    undo = null;
    off();
  };
  return undo;
}
