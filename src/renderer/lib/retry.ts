import { RpcError } from '../../shared/rpc/errors';

/** Pauses before a read that failed for a passing reason is tried again. */
export const QUIET_RETRY_MS: readonly number[] = [1_000, 3_000, 8_000];

/** A failure that trying again fixes by itself: the host was slow, or went away and comes back. */
export function isPassing(error: unknown): boolean {
  return error instanceof RpcError && (error.code === 'timeout' || error.code === 'disconnected');
}

/**
 * Runs a read, and runs it again quietly while it fails for a passing reason, so a screen keeps
 * its loading state instead of asking the person to try again. Any other failure, or the last
 * one, is thrown: that is the one a screen shows.
 */
export async function quietly<T>(
  read: () => Promise<T>,
  delaysMs: readonly number[] = QUIET_RETRY_MS,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const delay = delaysMs[attempt];
      if (delay === undefined || !isPassing(error)) throw error;
      await wait(delay);
    }
  }
}
