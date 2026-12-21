import { toast } from '../../../ui/Toast';

/**
 * A failed call, said where the person is. Kept apart from the Code section's own `report` so
 * the turn's footer (in `features/thread`) does not pull the section in with it.
 */
export function report(error: unknown): void {
  toast({ text: error instanceof Error ? error.message : String(error), tone: 'error' });
}
