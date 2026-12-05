/**
 * Keeping account details and secrets out of logs, errors and recorded fixtures.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER = /(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const TOKEN_LIKE = /\b(sk|rk|pk|ghp|gho|github_pat)[-_][A-Za-z0-9_-]{12,}\b/g;

/** Masks emails and anything shaped like a token. */
export function maskSecrets(text: string): string {
  return text
    .replace(EMAIL, (email) => `${email[0]}***@***`)
    .replace(BEARER, '$1***')
    .replace(TOKEN_LIKE, '$1-***');
}

/** Fields of the tool's replies that identify the person, the machine or the account. */
const IDENTIFYING_KEYS = new Set([
  'email',
  'userId',
  'accountId',
  'chatgptAccountId',
  'workspaceName',
  'workspaceRouting',
  'installationId',
  'serverName',
  'instructionSources',
  'gitInfo',
]);

export interface FixturePaths {
  /** Real folders, each replaced by the placeholder next to it. */
  readonly replace: readonly (readonly [string, string])[];
}

/** Replaces real folders inside one string, whatever the slash style or letter case. */
function replacePaths(text: string, paths: FixturePaths): string {
  let out = text;
  const pairs = [...paths.replace].sort((a, b) => b[0].length - a[0].length);
  for (const [real, placeholder] of pairs) {
    if (real === '') continue;
    const variants = new Set([real, real.replaceAll('\\', '/')]);
    for (const variant of variants) {
      const needle = variant.toLowerCase();
      let index = out.toLowerCase().indexOf(needle);
      while (index !== -1) {
        out = out.slice(0, index) + placeholder + out.slice(index + variant.length);
        index = out.toLowerCase().indexOf(needle, index + placeholder.length);
      }
    }
  }
  return out;
}

function scrub(value: unknown, paths: FixturePaths): unknown {
  if (typeof value === 'string') return maskSecrets(replacePaths(value, paths));
  if (Array.isArray(value)) return value.map((inner) => scrub(inner, paths));
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (IDENTIFYING_KEYS.has(key)) {
      out[key] = inner === null ? null : Array.isArray(inner) ? [] : 'masked';
      continue;
    }
    out[replacePaths(key, paths)] = scrub(inner, paths);
  }
  return out;
}

/** Notifications that describe the person's own setup rather than the session. */
const DROPPED_METHODS = new Set([
  'remoteControl/status/changed',
  'mcpServer/startupStatus/updated',
  'configWarning',
  'warning',
  'app/list/updated',
  'skills/changed',
  'account/updated',
]);

/** Replies that hold the person's whole setup keep only the fields the driver reads. */
function reduceReply(method: string, result: unknown): unknown {
  if (method !== 'config/read' || typeof result !== 'object' || result === null) return result;
  const config = (result as { config?: Record<string, unknown> }).config ?? {};
  return {
    config: {
      model: config.model ?? null,
      model_reasoning_effort: config.model_reasoning_effort ?? null,
    },
    origins: {},
    layers: null,
  };
}

/**
 * Makes recorded wire messages safe to commit: identifying fields masked, real
 * folders replaced, emails and tokens masked, the person's own setup dropped
 * or reduced. It remembers each connection's requests so that a reply can be
 * judged by the method it answers.
 */
export class WireSanitizer {
  private readonly paths: FixturePaths;
  private readonly keepServers: ReadonlySet<string>;
  private readonly methods = new Map<string, string>();

  constructor(paths: FixturePaths, keepServers: ReadonlySet<string>) {
    this.paths = paths;
    this.keepServers = keepServers;
  }

  /** The safe form of one message, or `null` when it should not be kept. */
  message(
    connection: number,
    direction: 'in' | 'out',
    message: unknown,
  ): Record<string, unknown> | null {
    if (typeof message !== 'object' || message === null) return null;
    const record = { ...(message as Record<string, unknown>) };
    const method = typeof record.method === 'string' ? record.method : null;
    const id = record.id;
    const key = `${connection}:${String(id)}`;
    if (direction === 'out' && method && id !== undefined) this.methods.set(key, method);
    if (direction === 'in' && !method && id !== undefined) {
      const answered = this.methods.get(key);
      this.methods.delete(key);
      if (answered && 'result' in record) record.result = reduceReply(answered, record.result);
    }
    if (method && DROPPED_METHODS.has(method)) {
      const params = record.params as { name?: unknown } | undefined;
      const server = typeof params?.name === 'string' ? params.name : null;
      const ours = method === 'mcpServer/startupStatus/updated' && server !== null;
      if (!(ours && this.keepServers.has(server))) return null;
    }
    return scrub(record, this.paths) as Record<string, unknown>;
  }
}
