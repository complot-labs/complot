/**
 * Whether Windows holds notifications back right now: focus assist's quiet
 * time, a full-screen game or video, a presentation. Asked once per
 * notification (a cheap system call), never polled. The function is loaded
 * on first use; when it cannot be (no FFI in this build), nothing is quiet.
 */

// SHQueryUserNotificationState answers one of these.
const QUNS_BUSY = 2;
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;
const QUNS_PRESENTATION_MODE = 4;
const QUNS_QUIET_TIME = 6;
const QUNS_APP = 7;
const QUIET = new Set([
  QUNS_BUSY,
  QUNS_RUNNING_D3D_FULL_SCREEN,
  QUNS_PRESENTATION_MODE,
  QUNS_QUIET_TIME,
  QUNS_APP,
]);

type Query = (out: number[]) => number;

let query: Promise<Query | null> | null = null;

async function load(): Promise<Query | null> {
  if (process.platform !== 'win32') return null;
  try {
    const koffi = (await import('koffi')).default;
    const shell32 = koffi.load('shell32.dll');
    const fn = shell32.func('int __stdcall SHQueryUserNotificationState(_Out_ int *pquns)');
    return (out) => fn(out) as number;
  } catch {
    return null;
  }
}

/** The raw state, for diagnostics; `null` when it cannot be read. */
export async function notificationState(): Promise<number | null> {
  query ??= load();
  const fn = await query;
  if (fn === null) return null;
  const out = [0];
  try {
    // S_OK is 0.
    return fn(out) === 0 ? (out[0] ?? null) : null;
  } catch {
    return null;
  }
}

export async function quietTime(): Promise<boolean> {
  const state = await notificationState();
  return state !== null && QUIET.has(state);
}
