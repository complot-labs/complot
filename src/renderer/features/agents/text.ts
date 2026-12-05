/** Small readings of message text: what a one-line preview shows, and which message is the app's own. */
import { agentsStrings } from './strings';

/** The message the app sends on an agent's behalf when it is created, in either language. */
const HELLOS: ReadonlySet<string> = new Set([
  agentsStrings.en.firstMessage,
  agentsStrings.es.firstMessage,
]);

export function isHello(text: string): boolean {
  return HELLOS.has(text.trim());
}

export { plainLine } from '../../../shared/plain';
