import type { Logger } from '../../node/log';
import type { RepoInfo } from '../../shared/git';
import {
  blockedReason,
  type ConnectWith,
  type CredentialSource,
  type CredentialSourceInfo,
  type HostingAccount,
  type HostingConnection,
  type HostingDomain,
  type MergeMethod,
  type PullRequestDetail,
  type PullRequestLink,
  type PullRequestSummary,
  type RepoRef,
  type ReviewComment,
} from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import type { Issue } from '../../shared/work';
import type { HostingForGit } from '../git/service';
import type { Database } from '../kernel/database';
import type { CredentialSources } from './credentials';
import { GitHubClient } from './github';
import {
  allowedMethods,
  checkFromRun,
  checkFromStatus,
  type GhCheckRun,
  type GhComment,
  type GhIssue,
  type GhPull,
  type GhRepo,
  type GhReview,
  type GhStatus,
  type GhUser,
  mapComment,
  mapReview,
  mapSummary,
  reviewDecision,
  reviewThreads,
  summarizeChecks,
  withClosing,
} from './map';
import { repoKey } from './remotes';
import { PullRequestWatcher } from './watch';

type Events = HostingDomain['events'];

/** Every event of the domain, as other host domains hear it (`subscribe`). */
export type HostingEvent = {
  [E in keyof Events & string]: { readonly type: E; readonly payload: Events[E] };
}[keyof Events & string];

export interface SecretBox {
  encrypt(text: string): Promise<string>;
  decrypt(cipher: string): Promise<string>;
}

export interface HostingServiceOptions {
  readonly db: Database;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly settings: {
    mergeMethod(): MergeMethod;
    openAsDraft(): boolean;
    deleteBranchOnMerge(): boolean;
  };
  readonly credentials: CredentialSources;
  /** The OS-protected store; `null` when unavailable (a pasted token cannot be kept then). */
  readonly secrets: SecretBox | null;
  readonly apiUrl: string;
  readonly fetch?: typeof fetch;
  readonly inspect: (folder: string) => Promise<RepoInfo>;
  /** Poll timing for the watcher (tests shorten it). */
  readonly watchTiming?: {
    readonly fastMs: number;
    readonly maxMs: number;
    readonly offlineMs: number;
  };
}

export const hostingMigrations = [
  {
    name: 'create-hosting-accounts',
    up: `
      CREATE TABLE hosting_accounts (
        host TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        login TEXT NOT NULL,
        name TEXT,
        avatar_url TEXT,
        scopes TEXT,
        secret TEXT,
        state TEXT NOT NULL DEFAULT 'connected',
        connected_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    name: 'create-hosting-links',
    up: `
      CREATE TABLE hosting_links (
        thread_id TEXT NOT NULL,
        host TEXT NOT NULL,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        number INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'watching',
        last TEXT,
        PRIMARY KEY (thread_id, host, owner, name, number)
      ) STRICT;
    `,
  },
] as const;

interface AccountRow {
  host: string;
  source: CredentialSource;
  login: string;
  name: string | null;
  avatar_url: string | null;
  scopes: string | null;
  secret: string | null;
  state: 'connected' | 'invalid' | 'sourceGone';
  connected_at: number;
}

const TOKEN_TTL_MS = 10 * 60_000;
const MEMO_TTL_MS = 10_000;
const REPO_TTL_MS = 10 * 60_000;
const NEEDED_SCOPES = ['repo', 'workflow'];

export class HostingService {
  readonly #options: HostingServiceOptions;
  readonly #client: GitHubClient;
  readonly #watcher: PullRequestWatcher;
  #token: { value: string; at: number } | null = null;
  /** What Git held when the person asked for this computer's sign-in and GitHub answered 401. */
  #refused: string | null = null;
  #signingIn: AbortController | null = null;
  readonly #memo = new Map<string, { at: number; value: Promise<PullRequestSummary | null> }>();
  readonly #repos = new Map<string, { at: number; value: GhRepo }>();
  readonly #listeners = new Set<(event: HostingEvent) => void>();
  #issueOf: ((repo: RepoRef, branch: string) => number | null) | null = null;

  constructor(options: HostingServiceOptions) {
    this.#options = options;
    this.#client = new GitHubClient({
      apiUrl: options.apiUrl,
      token: () => this.#currentToken(),
      onAuthFailed: () => this.#markAccount('invalid'),
      fetch: options.fetch,
    });
    this.#watcher = new PullRequestWatcher({
      db: options.db,
      log: options.log.child('watch'),
      read: (repo, number) => this.pullRequest(repo, number),
      self: () => this.#accountRow()?.login ?? null,
      connected: () => this.isConnected(),
      emit: (event, payload) => this.#emit(event, payload),
      timing: options.watchTiming,
    });
  }

  get client(): GitHubClient {
    return this.#client;
  }

  /** Publishes to the interface, then to the host domains that listen. */
  #emit<E extends keyof Events & string>(event: E, payload: Events[E]): void {
    if (event === 'pullRequestChanged') {
      // What was remembered about the repository's branches is older than this change.
      this.#forget((payload as Events['pullRequestChanged']).pullRequest.repo);
    }
    this.#options.emit(event, payload);
    for (const listener of [...this.#listeners]) {
      try {
        listener({ type: event, payload } as HostingEvent);
      } catch (error) {
        this.#options.log.warn('a hosting listener failed', {
          event,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  /** Every event the domain publishes, for other host domains. Returns the remover. */
  subscribe(listener: (event: HostingEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start(): void {
    this.#watcher.start();
  }

  shutdown(): void {
    this.cancelConnect();
    this.#watcher.stop();
  }

  // ---------------------------------------------------------- connection

  #accountRow(): AccountRow | null {
    return (
      (this.#options.db
        .prepare(
          'SELECT host, source, login, name, avatar_url, scopes, secret, state, connected_at FROM hosting_accounts WHERE host = ?',
        )
        .get('github') as unknown as AccountRow | undefined) ?? null
    );
  }

  #account(row: AccountRow): HostingAccount {
    const scopes = row.scopes === null ? null : (JSON.parse(row.scopes) as string[]);
    return {
      host: 'github',
      login: row.login,
      name: row.name,
      avatarUrl: row.avatar_url,
      source: row.source,
      scopes,
      missingScopes:
        scopes === null ? [] : NEEDED_SCOPES.filter((scope) => !scopes.includes(scope)),
      connectedAt: row.connected_at,
    };
  }

  connection(): HostingConnection {
    const row = this.#accountRow();
    if (row === null) return { state: 'notConnected', reason: 'never', source: null };
    if (row.state === 'connected') return { state: 'connected', account: this.#account(row) };
    return { state: 'notConnected', reason: row.state, source: row.source };
  }

  isConnected(): boolean {
    return this.#accountRow()?.state === 'connected';
  }

  sources(): Promise<CredentialSourceInfo[]> {
    return this.#options.credentials.sources();
  }

  #markAccount(state: AccountRow['state']): void {
    const row = this.#accountRow();
    this.#token = null;
    if (row === null || row.state === state) return;
    this.#options.db
      .prepare('UPDATE hosting_accounts SET state = ? WHERE host = ?')
      .run(state, 'github');
    this.#options.log.info('connection changed', { state });
    this.#emit('connectionChanged', this.connection());
    if (state !== 'connected') this.#watcher.pause();
  }

  async #currentToken(): Promise<string> {
    const row = this.#accountRow();
    if (row === null || row.state !== 'connected') {
      throw new RpcError('hosting.not_connected', 'GitHub is not connected', {
        reason: row === null ? 'never' : row.state,
      });
    }
    const now = Date.now();
    if (this.#token && (row.source === 'token' || now - this.#token.at < TOKEN_TTL_MS))
      return this.#token.value;
    let value: string | null;
    if (row.source === 'token') {
      if (this.#options.secrets === null || row.secret === null) {
        throw new RpcError(
          'hosting.storage_unavailable',
          'The saved token cannot be read on this machine',
        );
      }
      try {
        value = await this.#options.secrets.decrypt(row.secret);
      } catch {
        this.#markAccount('invalid');
        throw new RpcError('hosting.not_connected', 'The saved token could not be read', {
          reason: 'invalid',
        });
      }
    } else {
      value = await this.#options.credentials.read(row.source);
      if (value === null) {
        this.#markAccount('sourceGone');
        throw new RpcError(
          'hosting.not_connected',
          'The sign-in GitHub was connected with is gone',
          {
            reason: 'sourceGone',
          },
        );
      }
    }
    this.#token = { value, at: now };
    return value;
  }

  async connect(source: ConnectWith, pasted: string | null): Promise<HostingAccount> {
    if (source === 'computer') return this.#connectComputer();
    if (source === 'browser') return this.#connectBrowser();
    let token: string | null;
    if (source === 'token') {
      token = pasted?.trim() ?? null;
      if (!token || /\s/.test(token) || token.length > 512) {
        throw new RpcError('invalid_params', 'Paste a GitHub token');
      }
      if (this.#options.secrets === null) {
        throw new RpcError(
          'hosting.storage_unavailable',
          'Secure storage is not available, so the token cannot be kept',
        );
      }
    } else {
      const available = (await this.#options.credentials.sources()).find(
        (item) => item.source === source,
      );
      if (!available?.available) {
        throw new RpcError(
          'hosting.source_unavailable',
          available?.reason ?? 'This sign-in is not available',
          { source },
        );
      }
      token = await this.#options.credentials.read(source);
      if (token === null) {
        throw new RpcError(
          'hosting.source_unavailable',
          source === 'gh'
            ? 'The GitHub CLI is not signed in to github.com'
            : 'Git has no saved sign-in for github.com',
          { source },
        );
      }
    }
    return this.#accept(source, token);
  }

  /**
   * With what this computer is signed in with already: Git's own sign-in, then the `gh` CLI's.
   * One GitHub refuses is passed over for the next.
   */
  async #connectComputer(): Promise<HostingAccount> {
    const sources = await this.#options.credentials.sources();
    this.#refused = null;
    let refused: RpcError | null = null;
    for (const source of ['git', 'gh'] as const) {
      if (sources.find((item) => item.source === source)?.available !== true) continue;
      const token = await this.#options.credentials.read(source);
      if (token === null) continue;
      try {
        return await this.#accept(source, token);
      } catch (error) {
        // Only a refusal says something of this sign-in; no network says it of none.
        if (!(error instanceof RpcError) || error.code !== 'hosting.auth_failed') throw error;
        refused = error;
        if (source === 'git') this.#refused = token;
      }
    }
    const browser = sources.some((item) => item.browser);
    if (refused !== null && !browser) throw refused;
    throw new RpcError('hosting.source_unavailable', 'Nothing here is signed in to GitHub', {
      browser,
    });
  }

  /** The person signs in in the browser; what comes back goes where Git keeps its sign-ins. */
  async #connectBrowser(): Promise<HostingAccount> {
    this.cancelConnect();
    const stop = new AbortController();
    this.#signingIn = stop;
    try {
      const signed = await this.#options.credentials.signIn(stop.signal, this.#refused);
      if (stop.signal.aborted) throw new RpcError('hosting.cancelled', 'The sign-in was stopped');
      if (signed === null) {
        throw new RpcError(
          'hosting.source_unavailable',
          'The sign-in in the browser was not finished',
          { browser: true },
        );
      }
      const account = await this.#accept('git', signed.token);
      this.#refused = null;
      await signed.keep();
      return account;
    } finally {
      if (this.#signingIn === stop) this.#signingIn = null;
    }
  }

  /** Stops waiting for the sign-in in the browser, if one is on. */
  cancelConnect(): void {
    this.#signingIn?.abort();
    this.#signingIn = null;
  }

  /** Asks GitHub whose the token is, and connects as them. Throws when it is refused. */
  async #accept(source: CredentialSource, value: string): Promise<HostingAccount> {
    const probe = new GitHubClient({
      apiUrl: this.#options.apiUrl,
      token: async () => value,
      onAuthFailed: () => undefined,
      fetch: this.#options.fetch,
    });
    const response = await probe.get<GhUser>('/user', { cache: false });
    const scopesHeader = response.headers.get('x-oauth-scopes');
    const scopes =
      scopesHeader === null
        ? null
        : scopesHeader
            .split(',')
            .map((scope) => scope.trim())
            .filter((scope) => scope !== '');
    const secret =
      source === 'token' && this.#options.secrets
        ? await this.#options.secrets.encrypt(value)
        : null;
    this.#options.db
      .prepare(
        `INSERT OR REPLACE INTO hosting_accounts (host, source, login, name, avatar_url, scopes, secret, state, connected_at)
         VALUES ('github', ?, ?, ?, ?, ?, ?, 'connected', ?)`,
      )
      .run(
        source,
        response.data.login,
        response.data.name ?? null,
        response.data.avatar_url ?? null,
        scopes === null ? null : JSON.stringify(scopes),
        secret,
        Date.now(),
      );
    this.#token = { value, at: Date.now() };
    this.#client.clearCache();
    this.#memo.clear();
    const connection = this.connection();
    this.#emit('connectionChanged', connection);
    this.#watcher.resume();
    if (connection.state !== 'connected')
      throw new RpcError('hosting.not_connected', 'GitHub is not connected');
    return connection.account;
  }

  disconnect(): void {
    this.#options.db.prepare('DELETE FROM hosting_accounts WHERE host = ?').run('github');
    this.#token = null;
    this.#client.clearCache();
    this.#memo.clear();
    this.#watcher.pause();
    this.#emit('connectionChanged', this.connection());
  }

  // ------------------------------------------------------- repositories

  async repository(folder: string): Promise<RepoRef | null> {
    const info = await this.#options.inspect(folder);
    return info.repo;
  }

  async #repo(repo: RepoRef): Promise<GhRepo> {
    const key = repoKey(repo);
    const cached = this.#repos.get(key);
    if (cached && Date.now() - cached.at < REPO_TTL_MS) return cached.value;
    const value = (await this.#client.get<GhRepo>(`/repos/${enc(repo.owner)}/${enc(repo.name)}`))
      .data;
    this.#repos.set(key, { at: Date.now(), value });
    return value;
  }

  // ------------------------------------------------------ pull requests

  async #checks(repo: RepoRef, sha: string) {
    const base = `/repos/${enc(repo.owner)}/${enc(repo.name)}/commits/${enc(sha)}`;
    const [runs, statuses] = await Promise.all([
      this.#client.get<{ check_runs: GhCheckRun[] }>(
        `${base}/check-runs?per_page=100&filter=latest`,
      ),
      this.#client.get<{ statuses: GhStatus[] }>(`${base}/status`),
    ]);
    const latestStatus = new Map<string, GhStatus>();
    for (const status of statuses.data?.statuses ?? []) {
      if (!latestStatus.has(status.context)) latestStatus.set(status.context, status);
    }
    return [
      ...(runs.data?.check_runs ?? []).map(checkFromRun),
      ...[...latestStatus.values()].map(checkFromStatus),
    ];
  }

  async #reviews(repo: RepoRef, number: number) {
    const reviews = await this.#client.get<GhReview[]>(
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}/reviews?per_page=100`,
    );
    return (reviews.data ?? []).map(mapReview);
  }

  async #pull(repo: RepoRef, number: number): Promise<GhPull> {
    return (
      await this.#client.get<GhPull>(`/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}`)
    ).data;
  }

  async #summaryOf(repo: RepoRef, pull: GhPull): Promise<PullRequestSummary> {
    const [checks, reviews] = await Promise.all([
      this.#checks(repo, pull.head.sha),
      this.#reviews(repo, pull.number),
    ]);
    const requested = (pull.requested_reviewers?.length ?? 0) + (pull.requested_teams?.length ?? 0);
    return mapSummary(repo, pull, summarizeChecks(checks), reviewDecision(reviews, requested));
  }

  async summary(repo: RepoRef, number: number): Promise<PullRequestSummary> {
    return this.#summaryOf(repo, await this.#pull(repo, number));
  }

  async pullRequestForBranch(repo: RepoRef, branch: string): Promise<PullRequestSummary | null> {
    const key = `${repoKey(repo)}#${branch}`;
    const cached = this.#memo.get(key);
    if (cached && Date.now() - cached.at < MEMO_TTL_MS) return cached.value;
    const value = (async () => {
      const list = await this.#client.get<GhPull[]>(
        `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls?state=all&head=${enc(`${repo.owner}:${branch}`)}&sort=updated&direction=desc&per_page=10`,
      );
      const pulls = list.data ?? [];
      const chosen = pulls.find((pull) => pull.state === 'open') ?? pulls[0];
      if (chosen === undefined) return null;
      return this.#summaryOf(repo, await this.#pull(repo, chosen.number));
    })();
    this.#memo.set(key, { at: Date.now(), value });
    value.catch(() => this.#memo.delete(key));
    return value;
  }

  #forget(repo: RepoRef): void {
    const prefix = `${repoKey(repo)}#`;
    for (const key of this.#memo.keys()) if (key.startsWith(prefix)) this.#memo.delete(key);
  }

  async pullRequests(
    repo: RepoRef,
    state: 'open' | 'closed' | 'all',
  ): Promise<PullRequestSummary[]> {
    const list = await this.#client.get<GhPull[]>(
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls?state=${state}&sort=updated&direction=desc&per_page=30`,
    );
    const pulls = list.data ?? [];
    // Checks and reviews are read for open pull requests only; closed ones keep their final state.
    return Promise.all(
      pulls.map(async (pull) =>
        pull.state === 'open'
          ? this.#summaryOf(repo, pull)
          : mapSummary(repo, pull, summarizeChecks([]), null),
      ),
    );
  }

  async pullRequest(repo: RepoRef, number: number): Promise<PullRequestDetail> {
    const pull = await this.#pull(repo, number);
    const base = `/repos/${enc(repo.owner)}/${enc(repo.name)}`;
    const [checkRuns, reviews, reviewComments, comments, repoInfo] = await Promise.all([
      this.#checks(repo, pull.head.sha),
      this.#reviews(repo, number),
      this.#client.get<GhComment[]>(`${base}/pulls/${number}/comments?per_page=100`),
      this.#client.get<GhComment[]>(`${base}/issues/${number}/comments?per_page=100`),
      this.#repo(repo),
    ]);
    const requested = (pull.requested_reviewers?.length ?? 0) + (pull.requested_teams?.length ?? 0);
    const summary = mapSummary(
      repo,
      pull,
      summarizeChecks(checkRuns),
      reviewDecision(reviews, requested),
    );
    // What was just read is newer than any summary remembered for this repository:
    // the next question about one of its branches reads again.
    this.#forget(repo);
    return {
      ...summary,
      body: pull.body ?? '',
      checkRuns,
      reviews,
      threads: reviewThreads(reviewComments.data ?? []),
      comments: (comments.data ?? []).map(mapComment),
      allowedMergeMethods: allowedMethods(repoInfo),
      requestedReviewers: (pull.requested_reviewers ?? []).map((user) => user.login),
      blockedReason: blockedReason(summary),
    };
  }

  /** Who knows the issue a branch's work was started for: its pull request then closes it. */
  setIssueSource(source: (repo: RepoRef, branch: string) => number | null): void {
    this.#issueOf = source;
  }

  async createPullRequest(params: {
    repo: RepoRef;
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<{ pullRequest: PullRequestSummary; existing: boolean }> {
    const { repo } = params;
    if (params.head === params.base) {
      throw new RpcError('hosting.rejected', 'A pull request needs a branch other than its base', {
        status: 422,
      });
    }
    this.#forget(repo);
    const findOpen = async (): Promise<GhPull | undefined> => {
      const list = await this.#client.get<GhPull[]>(
        `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls?state=open&head=${enc(`${repo.owner}:${params.head}`)}&per_page=5`,
        { cache: false },
      );
      return (list.data ?? [])[0];
    };
    const open = await findOpen();
    if (open) return { pullRequest: await this.summary(repo, open.number), existing: true };
    const issue = this.#issueOf?.(repo, params.head) ?? null;
    try {
      const created = await this.#client.request<GhPull>(
        'POST',
        `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls`,
        {
          title: params.title,
          body: issue === null ? params.body : withClosing(params.body, issue),
          head: params.head,
          base: params.base,
          draft: params.draft,
          maintainer_can_modify: true,
        },
      );
      this.#forget(repo);
      return { pullRequest: await this.#summaryOf(repo, created.data), existing: false };
    } catch (error) {
      if (
        error instanceof RpcError &&
        error.code === 'hosting.rejected' &&
        /already exists/i.test(error.message + JSON.stringify(error.data))
      ) {
        const again = await findOpen();
        if (again) return { pullRequest: await this.summary(repo, again.number), existing: true };
      }
      throw error;
    }
  }

  async updatePullRequest(
    repo: RepoRef,
    number: number,
    changes: { title: string | null; body: string | null; base: string | null },
  ): Promise<PullRequestSummary> {
    const body: Record<string, string> = {};
    if (changes.title !== null) body.title = changes.title;
    if (changes.body !== null) body.body = changes.body;
    if (changes.base !== null) body.base = changes.base;
    const updated = await this.#client.request<GhPull>(
      'PATCH',
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}`,
      body,
    );
    this.#forget(repo);
    return this.#summaryOf(repo, updated.data);
  }

  async mergePullRequest(
    repo: RepoRef,
    number: number,
    method: MergeMethod | null,
    expectedHead: string | null,
  ): Promise<PullRequestSummary> {
    const detail = await this.pullRequest(repo, number);
    if (expectedHead !== null && detail.headSha !== expectedHead) {
      throw new RpcError(
        'hosting.not_mergeable',
        'New commits arrived since you looked; nothing was merged',
        {
          reason: 'headChanged',
        },
      );
    }
    if (detail.blockedReason !== null && detail.blockedReason !== 'unknown') {
      throw new RpcError('hosting.not_mergeable', 'This pull request cannot be merged now', {
        reason: detail.blockedReason,
      });
    }
    const chosen = method ?? this.#options.settings.mergeMethod();
    if (!detail.allowedMergeMethods.includes(chosen)) {
      throw new RpcError(
        'hosting.not_mergeable',
        'The repository does not allow this merge method',
        {
          reason: 'methodNotAllowed',
          allowed: detail.allowedMergeMethods,
        },
      );
    }
    await this.#client
      .request('PUT', `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}/merge`, {
        merge_method: chosen,
        sha: detail.headSha,
      })
      .catch((error: unknown) => {
        // The repository's merge settings may have changed since they were read.
        if (error instanceof RpcError && error.code === 'hosting.not_mergeable')
          this.#repos.delete(repoKey(repo));
        throw error;
      });
    this.#forget(repo);
    this.#watcher.changedHere(repo, number);
    if (this.#options.settings.deleteBranchOnMerge()) {
      const repoInfo = await this.#repo(repo).catch(() => null);
      if (repoInfo !== null && repoInfo.delete_branch_on_merge !== true) {
        await this.#client
          .request(
            'DELETE',
            `/repos/${enc(repo.owner)}/${enc(repo.name)}/git/refs/heads/${detail.headBranch.split('/').map(enc).join('/')}`,
          )
          .catch((error: unknown) =>
            this.#options.log.info('branch kept after merge', {
              code: error instanceof RpcError ? error.code : 'unknown',
            }),
          );
      }
    }
    return this.summary(repo, number);
  }

  async closePullRequest(repo: RepoRef, number: number): Promise<PullRequestSummary> {
    const updated = await this.#client.request<GhPull>(
      'PATCH',
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}`,
      {
        state: 'closed',
      },
    );
    this.#forget(repo);
    this.#watcher.changedHere(repo, number);
    return this.#summaryOf(repo, updated.data);
  }

  async markReady(repo: RepoRef, number: number): Promise<PullRequestSummary> {
    const pull = await this.#pull(repo, number);
    if (pull.draft === true && pull.node_id) {
      await this.#client.graphql(
        'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { number } } }',
        { id: pull.node_id },
      );
    }
    this.#forget(repo);
    this.#client.clearCache();
    this.#watcher.changedHere(repo, number);
    return this.summary(repo, number);
  }

  /** Merges the base branch into the pull request's branch on the service; it refuses when they conflict. */
  async updateBranch(repo: RepoRef, number: number, expectedHead: string | null): Promise<void> {
    await this.#client.request(
      'PUT',
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}/update-branch`,
      expectedHead === null ? {} : { expected_head_sha: expectedHead },
    );
    this.#forget(repo);
    this.#client.clearCache();
  }

  /** Asks people for a review; one who already gave a review is asked to look again. */
  async requestReview(repo: RepoRef, number: number, reviewers: readonly string[]): Promise<void> {
    await this.#client.request(
      'POST',
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}/requested_reviewers`,
      { reviewers },
    );
    this.#forget(repo);
    this.#client.clearCache();
  }

  async comment(repo: RepoRef, number: number, body: string): Promise<ReviewComment> {
    const created = await this.#client.request<GhComment>(
      'POST',
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/issues/${number}/comments`,
      { body },
    );
    return mapComment(created.data);
  }

  async reply(
    repo: RepoRef,
    number: number,
    commentId: number,
    body: string,
  ): Promise<ReviewComment> {
    const created = await this.#client.request<GhComment>(
      'POST',
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/pulls/${number}/comments/${commentId}/replies`,
      { body },
    );
    return mapComment(created.data);
  }

  /** The tail of a failed check's log: GitHub Actions job logs when available, else the check's own output. */
  async checkLog(
    repo: RepoRef,
    checkId: string,
  ): Promise<{ text: string; truncated: boolean } | null> {
    const match = /^run:(\d+)$/.exec(checkId);
    if (!match) return null;
    const id = match[1] ?? '';
    const base = `/repos/${enc(repo.owner)}/${enc(repo.name)}`;
    const run = (await this.#client.get<GhCheckRun>(`${base}/check-runs/${id}`)).data;
    if (run.app?.slug === 'github-actions') {
      try {
        const redirect = await this.#client.request<unknown>(
          'GET',
          `${base}/actions/jobs/${id}/logs`,
          undefined,
          {
            redirect: 'manual',
            cache: false,
          },
        );
        const location = redirect.headers.get('location');
        if (location) {
          // The log host is not GitHub's API: no credential goes there.
          const response = await (this.#options.fetch ?? fetch)(location, {
            signal: AbortSignal.timeout(20_000),
          });
          if (response.ok) return tail(await response.text(), 8000);
        }
      } catch (error) {
        this.#options.log.debug('job log unavailable', {
          code: error instanceof RpcError ? error.code : 'unknown',
        });
      }
    }
    const output = [run.output?.title, run.output?.summary, run.output?.text]
      .filter(Boolean)
      .join('\n\n');
    return output === '' ? null : tail(output, 8000);
  }

  // ------------------------------------------------------------ issues

  /** The repository's open issues, the latest changed first; pull requests left out. */
  async openIssues(repo: RepoRef): Promise<Issue[]> {
    const list = await this.#client.get<GhIssue[]>(
      `/repos/${enc(repo.owner)}/${enc(repo.name)}/issues?state=open&sort=updated&direction=desc&per_page=60`,
    );
    return (list.data ?? [])
      .filter((issue) => issue.pull_request === undefined)
      .map((issue) => ({
        number: issue.number,
        title: issue.title,
        body: issue.body ?? '',
        url: issue.html_url,
        author: issue.user?.login ?? null,
        labels: (issue.labels ?? []).flatMap((label) => {
          const name = typeof label === 'string' ? label : label.name;
          return name == null || name === '' ? [] : [name];
        }),
        updatedAt: Date.parse(issue.updated_at) || 0,
      }));
  }

  // ------------------------------------------------------------- links

  link(threadId: string, repo: RepoRef, number: number): PullRequestLink {
    return this.#watcher.link(threadId, repo, number);
  }

  unlink(threadId: string): void {
    this.#watcher.unlink(threadId);
  }

  links(threadId: string | null): PullRequestLink[] {
    return this.#watcher.links(threadId);
  }

  nudge(threadId: string): void {
    this.#watcher.nudgeThread(threadId);
  }

  /** For the git domain. */
  readonly forGit: HostingForGit = {
    isConnected: () => this.isConnected(),
    pullRequestForBranch: (repo, branch) => this.pullRequestForBranch(repo, branch),
    openPullRequest: (params) => this.createPullRequest(params),
    mergePullRequest: (params) =>
      this.mergePullRequest(params.repo, params.number, null, params.expectedHead),
    linkThread: async (threadId, repo, number) => {
      this.link(threadId, repo, number);
    },
    pushToken: async () => {
      try {
        return await this.#currentToken();
      } catch {
        return null;
      }
    },
    draftByDefault: () => this.#options.settings.openAsDraft(),
    afterPush: (repo, branch) => {
      this.#forget(repo);
      this.#watcher.nudgeBranch(repo, branch);
    },
  };
}

function enc(part: string): string {
  return encodeURIComponent(part);
}

function tail(text: string, limit: number): { text: string; truncated: boolean } {
  return text.length > limit
    ? { text: text.slice(-limit), truncated: true }
    : { text, truncated: false };
}
