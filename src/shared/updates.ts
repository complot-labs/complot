/**
 * Updates of the app itself. They exist only when the build was given an
 * update feed (`MAIN_VITE_UPDATE_FEED` at build time) and that feed has
 * answered with a release once; before that the state is `none` and no update
 * control exists anywhere.
 *
 * Main checks and downloads; this domain only holds the state for the window
 * and passes the person's requests to main, which listens to its events.
 */

export type UpdateState =
  /** This build has no feed, or its feed has not answered with a release yet. */
  | { readonly kind: 'none' }
  | { readonly kind: 'idle'; readonly checkedAt: number | null }
  | { readonly kind: 'checking'; readonly checkedAt: number | null }
  | {
      readonly kind: 'downloading';
      readonly version: string;
      /** 0 – 100, or `null` while the size is not known. */
      readonly percent: number | null;
    }
  /** Downloaded and verified: "Update" in the title bar restarts into it. */
  | { readonly kind: 'ready'; readonly version: string }
  /** The person pressed Update: main asks when something runs, then the app restarts into it. */
  | { readonly kind: 'restarting'; readonly version: string }
  | {
      readonly kind: 'error';
      /** The updater's reason; may be empty when it gave none. */
      readonly message: string;
      readonly checkedAt: number | null;
      /**
       * Where the installer of the release it was getting is, to be had by hand; `null` when no
       * release was read (the feed could not be reached or read).
       */
      readonly installer: string | null;
    };

export interface UpdatesDomain {
  methods: {
    state: { params: undefined; result: UpdateState };
    /** Main reports its state (refused from any other peer). */
    report: { params: UpdateState; result: void };
    /** Look for an update now. */
    check: { params: undefined; result: void };
    /** Restart into the downloaded update; main asks first when something is running. */
    install: { params: undefined; result: void };
  };
  events: {
    changed: UpdateState;
    checkRequested: { readonly at: number };
    /** `phone`: asked from a paired phone, where the person already said yes to it. */
    installRequested: { readonly at: number; readonly from?: 'phone' };
  };
}

const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,64})?$/;

export function isVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value);
}

/** A state from across a process boundary, or `undefined` when it is not one. */
export function parseUpdateState(value: unknown): UpdateState | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const time = (x: unknown): x is number | null =>
    x === null || (typeof x === 'number' && Number.isFinite(x));
  switch (v.kind) {
    case 'none':
      return { kind: 'none' };
    case 'idle':
    case 'checking':
      return time(v.checkedAt) ? { kind: v.kind, checkedAt: v.checkedAt } : undefined;
    case 'downloading':
      if (!isVersion(v.version)) return undefined;
      if (v.percent !== null && (typeof v.percent !== 'number' || v.percent < 0 || v.percent > 100))
        return undefined;
      return { kind: 'downloading', version: v.version, percent: v.percent as number | null };
    case 'ready':
    case 'restarting':
      return isVersion(v.version) ? { kind: v.kind, version: v.version } : undefined;
    case 'error': {
      const installer = v.installer ?? null;
      if (installer !== null && !isWebAddress(installer)) return undefined;
      return typeof v.message === 'string' && time(v.checkedAt)
        ? { kind: 'error', message: v.message.slice(0, 300), checkedAt: v.checkedAt, installer }
        : undefined;
    }
    default:
      return undefined;
  }
}

/** An `http(s)` address of reasonable length: the only kind the window may open in the browser. */
function isWebAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/** `a` is newer than `b` (numeric parts; a pre-release is older than its release). */
export function isNewer(a: string, b: string): boolean {
  const parse = (text: string) => {
    const [core = '', pre = ''] = text.split(/[-+]/, 2);
    return { parts: core.split('.').map((part) => Number(part)), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let index = 0; index < 3; index++) {
    const left = x.parts[index] ?? 0;
    const right = y.parts[index] ?? 0;
    if (left !== right) return left > right;
  }
  if (x.pre === y.pre) return false;
  if (x.pre === '') return true;
  if (y.pre === '') return false;
  return x.pre > y.pre;
}
