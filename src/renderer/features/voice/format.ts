/** m:ss, or h:mm:ss past an hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** Whole percent of a download, never 100 before the last byte. */
export function percentOf(received: number, total: number): number {
  if (total <= 0 || received <= 0) return 0;
  if (received >= total) return 100;
  return Math.min(99, Math.floor((received / total) * 100));
}
