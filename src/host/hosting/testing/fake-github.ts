import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local stand-in for the parts of GitHub's REST and GraphQL API the hosting
 * domain uses, for tests and demos. Everything lives in memory; nothing is
 * sent anywhere. When a repository is backed by a local bare repository, a
 * pull request's head is read from that repository, so a real `git push`
 * followed by "open pull request" behaves like the real thing.
 *
 * It honours conditional requests (ETag / 304), reports rate-limit headers,
 * checks the bearer token and records every request (never the token itself).
 */

export interface FakeRepo {
  owner: string;
  name: string;
  default_branch: string;
  allow_squash_merge: boolean;
  allow_merge_commit: boolean;
  allow_rebase_merge: boolean;
  delete_branch_on_merge: boolean;
  /** A local bare repository that holds the branches. */
  bare: string | null;
}

export interface FakePull {
  number: number;
  node_id: string;
  title: string;
  body: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged: boolean;
  merged_at: string | null;
  mergeable: boolean | null;
  mergeable_state: string;
  head: { ref: string; sha: string; repo: { full_name: string } };
  base: { ref: string };
  user: { login: string };
  created_at: string;
  updated_at: string;
  requested_reviewers: { login: string }[];
  requested_teams: unknown[];
  html_url: string;
}

interface FakeCheckRun {
  id: number;
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
  html_url: string;
  details_url: string;
  started_at: string;
  completed_at: string | null;
  output: { title: string | null; summary: string | null; text: string | null };
  app: { slug: string };
  log: string | null;
}

interface FakeComment {
  id: number;
  user: { login: string };
  body: string;
  created_at: string;
  html_url: string;
  path?: string;
  line?: number | null;
  original_line?: number | null;
  position?: number | null;
  in_reply_to_id?: number;
}

interface FakeReview {
  id: number;
  user: { login: string };
  state: string;
  body: string;
  submitted_at: string;
}

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly authorized: boolean;
  readonly conditional: boolean;
  readonly status: number;
}

const JSON_TYPE = 'application/json; charset=utf-8';

export class FakeGitHub {
  readonly #server: Server;
  readonly #tokens = new Map<string, { login: string; name: string; scopes: string[] }>();
  readonly #repos = new Map<string, FakeRepo>();
  readonly #pulls = new Map<string, FakePull[]>();
  readonly #checks = new Map<string, FakeCheckRun[]>();
  readonly #statuses = new Map<
    string,
    {
      context: string;
      state: string;
      target_url: string;
      description: string;
      created_at: string;
      updated_at: string;
    }[]
  >();
  readonly #reviews = new Map<string, FakeReview[]>();
  readonly #reviewComments = new Map<string, FakeComment[]>();
  readonly #issueComments = new Map<string, FakeComment[]>();
  readonly #issues = new Map<string, { number: number; [field: string]: unknown }[]>();
  readonly #deletedBranches: string[] = [];
  readonly requests: RecordedRequest[] = [];
  #nextId = 1000;
  #rateRemaining = 5000;
  #offline = false;
  url = '';

  private constructor() {
    this.#server = createServer((request, response) => {
      void this.#handle(request, response).catch((error: unknown) => {
        this.#send(response, request, 500, {
          message: error instanceof Error ? error.message : 'error',
        });
      });
    });
  }

  static async start(): Promise<FakeGitHub> {
    const fake = new FakeGitHub();
    fake.#server.keepAliveTimeout = 60_000;
    await new Promise<void>((resolve) => fake.#server.listen(0, '127.0.0.1', resolve));
    const address = fake.#server.address() as AddressInfo;
    fake.url = `http://127.0.0.1:${address.port}`;
    return fake;
  }

  close(): Promise<void> {
    this.#server.closeAllConnections();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }

  // ------------------------------------------------------------- control

  addToken(token: string, login: string, scopes: string[] = ['repo', 'workflow']): void {
    this.#tokens.set(token, { login, name: `${login} (test)`, scopes });
  }

  revokeToken(token: string): void {
    this.#tokens.delete(token);
  }

  addRepo(owner: string, name: string, options: Partial<FakeRepo> = {}): FakeRepo {
    const repo: FakeRepo = {
      owner,
      name,
      default_branch: 'main',
      allow_squash_merge: true,
      allow_merge_commit: true,
      allow_rebase_merge: true,
      delete_branch_on_merge: false,
      bare: null,
      ...options,
    };
    this.#repos.set(key(owner, name), repo);
    return repo;
  }

  /** Makes the next calls fail as if the remaining rate limit were this. */
  setRateLimit(remaining: number): void {
    this.#rateRemaining = remaining;
  }

  /** Drops every connection attempt's answer (the client sees a network error). */
  setOffline(offline: boolean): void {
    this.#offline = offline;
  }

  pulls(owner: string, name: string): FakePull[] {
    return this.#pulls.get(key(owner, name)) ?? [];
  }

  pull(owner: string, name: string, number: number): FakePull {
    const pull = this.pulls(owner, name).find((item) => item.number === number);
    if (!pull) throw new Error(`no pull request #${number}`);
    return pull;
  }

  updatePull(owner: string, name: string, number: number, change: Partial<FakePull>): void {
    Object.assign(this.pull(owner, name, number), change, { updated_at: now() });
  }

  addPull(
    owner: string,
    name: string,
    head: string,
    sha: string,
    options: Partial<FakePull> = {},
  ): FakePull {
    const list = this.#pulls.get(key(owner, name)) ?? [];
    const number = list.length + 1;
    const pull: FakePull = {
      number,
      node_id: `PR_${owner}_${name}_${number}`,
      title: `Pull request ${number}`,
      body: '',
      state: 'open',
      draft: false,
      merged: false,
      merged_at: null,
      mergeable: true,
      mergeable_state: 'clean',
      head: { ref: head, sha, repo: { full_name: `${owner}/${name}` } },
      base: { ref: this.#repos.get(key(owner, name))?.default_branch ?? 'main' },
      user: { login: 'someone' },
      created_at: now(),
      updated_at: now(),
      requested_reviewers: [],
      requested_teams: [],
      html_url: `https://github.com/${owner}/${name}/pull/${number}`,
      ...options,
    };
    list.push(pull);
    this.#pulls.set(key(owner, name), list);
    return pull;
  }

  addCheckRun(
    owner: string,
    name: string,
    sha: string,
    run: {
      name: string;
      status?: FakeCheckRun['status'];
      conclusion?: string | null;
      summary?: string;
      log?: string;
    },
  ): number {
    const id = this.#nextId++;
    const list = this.#checks.get(`${key(owner, name)}@${sha}`) ?? [];
    list.push({
      id,
      name: run.name,
      status: run.status ?? 'completed',
      conclusion:
        run.status === undefined || run.status === 'completed'
          ? (run.conclusion ?? 'success')
          : null,
      html_url: `https://github.com/${owner}/${name}/runs/${id}`,
      details_url: `https://github.com/${owner}/${name}/runs/${id}`,
      started_at: now(),
      completed_at: run.status === undefined || run.status === 'completed' ? now() : null,
      output: { title: run.summary ? run.name : null, summary: run.summary ?? null, text: null },
      app: { slug: 'github-actions' },
      log: run.log ?? null,
    });
    this.#checks.set(`${key(owner, name)}@${sha}`, list);
    return id;
  }

  setCheckRun(
    owner: string,
    name: string,
    sha: string,
    id: number,
    change: { status: FakeCheckRun['status']; conclusion: string | null; summary?: string },
  ): void {
    const run = (this.#checks.get(`${key(owner, name)}@${sha}`) ?? []).find(
      (item) => item.id === id,
    );
    if (!run) throw new Error(`no check run ${id}`);
    run.status = change.status;
    run.conclusion = change.conclusion;
    run.completed_at = change.status === 'completed' ? now() : null;
    if (change.summary !== undefined)
      run.output = { title: run.name, summary: change.summary, text: null };
  }

  addStatus(
    owner: string,
    name: string,
    sha: string,
    context: string,
    state: 'success' | 'failure' | 'error' | 'pending',
  ): void {
    const list = this.#statuses.get(`${key(owner, name)}@${sha}`) ?? [];
    list.unshift({
      context,
      state,
      target_url: `https://ci.example.invalid/${context}`,
      description: `${context} ${state}`,
      created_at: now(),
      updated_at: now(),
    });
    this.#statuses.set(`${key(owner, name)}@${sha}`, list);
  }

  addReview(
    owner: string,
    name: string,
    number: number,
    login: string,
    state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED',
    body = '',
  ): number {
    const id = this.#nextId++;
    const list = this.#reviews.get(`${key(owner, name)}#${number}`) ?? [];
    list.push({ id, user: { login }, state, body, submitted_at: now() });
    this.#reviews.set(`${key(owner, name)}#${number}`, list);
    this.updatePull(owner, name, number, {});
    return id;
  }

  addReviewComment(
    owner: string,
    name: string,
    number: number,
    login: string,
    body: string,
    path: string,
    line: number,
    inReplyTo?: number,
  ): number {
    const id = this.#nextId++;
    const list = this.#reviewComments.get(`${key(owner, name)}#${number}`) ?? [];
    list.push({
      id,
      user: { login },
      body,
      created_at: now(),
      html_url: `https://github.com/${owner}/${name}/pull/${number}#discussion_r${id}`,
      path,
      line,
      original_line: line,
      position: 1,
      ...(inReplyTo === undefined ? {} : { in_reply_to_id: inReplyTo }),
    });
    this.#reviewComments.set(`${key(owner, name)}#${number}`, list);
    return id;
  }

  /** An open issue. Pull requests are in the same list, as the service gives them. */
  addIssue(
    owner: string,
    name: string,
    issue: { readonly title: string; readonly body?: string; readonly labels?: readonly string[] },
  ): number {
    const list = this.#issues.get(key(owner, name)) ?? [];
    const number = 200 + list.length;
    list.push({
      number,
      title: issue.title,
      body: issue.body ?? null,
      html_url: `https://github.com/${owner}/${name}/issues/${number}`,
      user: { login: 'someone' },
      labels: (issue.labels ?? []).map((label) => ({ name: label })),
      updated_at: now(),
    });
    this.#issues.set(key(owner, name), list);
    return number;
  }

  addIssueComment(
    owner: string,
    name: string,
    number: number,
    login: string,
    body: string,
  ): number {
    const id = this.#nextId++;
    const list = this.#issueComments.get(`${key(owner, name)}#${number}`) ?? [];
    list.push({
      id,
      user: { login },
      body,
      created_at: now(),
      html_url: `https://github.com/${owner}/${name}/pull/${number}#issuecomment-${id}`,
    });
    this.#issueComments.set(`${key(owner, name)}#${number}`, list);
    return id;
  }

  get deletedBranches(): readonly string[] {
    return this.#deletedBranches;
  }

  // ------------------------------------------------------------- serving

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.#offline) {
      request.socket.destroy();
      return;
    }
    const url = new URL(request.url ?? '/', this.url);
    const path = url.pathname;
    const method = request.method ?? 'GET';
    const body = method === 'GET' || method === 'DELETE' ? null : await readJson(request);

    // Job logs live on another host in the real service; no credential goes there.
    const logs = /^\/logs\/(\d+)$/.exec(path);
    if (logs) {
      const run = [...this.#checks.values()].flat().find((item) => item.id === Number(logs[1]));
      this.#record(request, path, run ? 200 : 404);
      response.writeHead(run ? 200 : 404, { 'Content-Type': 'text/plain' });
      response.end(run?.log ?? 'not found');
      return;
    }

    const auth = request.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const user = this.#tokens.get(token);
    if (!user) return this.#send(response, request, 401, { message: 'Bad credentials' });
    if (this.#rateRemaining <= 0) {
      return this.#send(response, request, 403, { message: 'API rate limit exceeded for user.' });
    }

    if (method === 'GET' && path === '/user') {
      return this.#send(
        response,
        request,
        200,
        {
          login: user.login,
          name: user.name,
          avatar_url: `https://avatars.example.invalid/${user.login}`,
        },
        { 'x-oauth-scopes': user.scopes.join(', ') },
      );
    }
    if (method === 'POST' && path === '/graphql') return this.#graphql(request, response, body);

    const match = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!match) return this.#send(response, request, 404, { message: 'Not Found' });
    const owner = decodeURIComponent(match[1] ?? '');
    const name = decodeURIComponent(match[2] ?? '');
    const rest = match[3] ?? '';
    const repo = this.#repos.get(key(owner, name));
    if (!repo) return this.#send(response, request, 404, { message: 'Not Found' });
    const repoKey = key(owner, name);

    if (method === 'GET' && rest === '') return this.#send(response, request, 200, repo);

    if (rest === '/issues' && method === 'GET') {
      const pulls = this.pulls(owner, name)
        .filter((pull) => pull.state === 'open')
        .map((pull) => ({ ...pull, pull_request: { url: pull.html_url } }));
      return this.#send(response, request, 200, [...(this.#issues.get(repoKey) ?? []), ...pulls]);
    }
    if (rest === '/pulls' && method === 'GET') {
      const state = url.searchParams.get('state') ?? 'open';
      const head = url.searchParams.get('head');
      const list = this.pulls(owner, name)
        .filter((pull) => state === 'all' || pull.state === state)
        .filter((pull) => head === null || `${owner}:${pull.head.ref}` === head)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.number - a.number);
      return this.#send(response, request, 200, list);
    }
    if (rest === '/pulls' && method === 'POST') {
      const input = body as {
        title?: string;
        body?: string;
        head?: string;
        base?: string;
        draft?: boolean;
      };
      if (!input.title || !input.head || !input.base) {
        return this.#send(response, request, 422, {
          message: 'Validation Failed',
          errors: [{ field: 'title', code: 'missing_field' }],
        });
      }
      if (
        this.pulls(owner, name).some(
          (pull) => pull.state === 'open' && pull.head.ref === input.head,
        )
      ) {
        return this.#send(response, request, 422, {
          message: 'Validation Failed',
          errors: [{ message: `A pull request already exists for ${owner}:${input.head}.` }],
        });
      }
      const sha = this.#branchSha(repo, input.head);
      if (sha === null) {
        return this.#send(response, request, 422, {
          message: 'Validation Failed',
          errors: [{ field: 'head', code: 'invalid' }],
        });
      }
      const pull = this.addPull(owner, name, input.head, sha, {
        title: input.title,
        body: input.body ?? '',
        draft: input.draft === true,
        base: { ref: input.base },
        user: { login: user.login },
        mergeable_state: input.draft ? 'draft' : 'clean',
      });
      return this.#send(response, request, 201, pull);
    }

    const pullMatch = /^\/pulls\/(\d+)(\/.*)?$/.exec(rest);
    if (pullMatch) {
      const number = Number(pullMatch[1]);
      const tail = pullMatch[2] ?? '';
      const pull = this.pulls(owner, name).find((item) => item.number === number);
      if (!pull) return this.#send(response, request, 404, { message: 'Not Found' });
      if (tail === '' && method === 'GET') {
        this.#refreshHead(repo, pull);
        return this.#send(response, request, 200, pull);
      }
      if (tail === '' && method === 'PATCH') {
        const input = body as {
          title?: string;
          body?: string;
          base?: string;
          state?: 'open' | 'closed';
        };
        if (input.title !== undefined) pull.title = input.title;
        if (input.body !== undefined) pull.body = input.body;
        if (input.base !== undefined) pull.base = { ref: input.base };
        if (input.state !== undefined) pull.state = input.state;
        pull.updated_at = now();
        return this.#send(response, request, 200, pull);
      }
      if (tail === '/merge' && method === 'PUT') {
        const input = body as { merge_method?: string; sha?: string };
        if (pull.state !== 'open' || pull.draft || pull.mergeable === false) {
          return this.#send(response, request, 405, { message: 'Pull Request is not mergeable' });
        }
        if (input.sha !== undefined && input.sha !== pull.head.sha) {
          return this.#send(response, request, 409, {
            message: 'Head branch was modified. Review and try the merge again.',
          });
        }
        const allowed = {
          squash: repo.allow_squash_merge,
          merge: repo.allow_merge_commit,
          rebase: repo.allow_rebase_merge,
        };
        if (!allowed[(input.merge_method ?? 'merge') as keyof typeof allowed]) {
          return this.#send(response, request, 405, { message: 'Merge method not allowed' });
        }
        Object.assign(pull, { state: 'closed', merged: true, merged_at: now(), updated_at: now() });
        return this.#send(response, request, 200, {
          sha: pull.head.sha,
          merged: true,
          message: 'Pull Request successfully merged',
        });
      }
      if (tail === '/update-branch' && method === 'PUT') {
        const input = body as { expected_head_sha?: string };
        if (pull.state !== 'open') {
          return this.#send(response, request, 422, { message: 'Pull request is closed' });
        }
        if (input.expected_head_sha !== undefined && input.expected_head_sha !== pull.head.sha) {
          return this.#send(response, request, 422, {
            message: 'expected head sha did not match current head ref',
          });
        }
        if (pull.mergeable === false) {
          return this.#send(response, request, 422, {
            message: 'merge conflict between base and head',
          });
        }
        Object.assign(pull, { mergeable_state: 'clean', updated_at: now() });
        return this.#send(response, request, 202, {
          message: 'Updating pull request branch.',
          url: pull.html_url,
        });
      }
      if (tail === '/reviews' && method === 'GET') {
        return this.#send(response, request, 200, this.#reviews.get(`${repoKey}#${number}`) ?? []);
      }
      if (tail === '/comments' && method === 'GET') {
        return this.#send(
          response,
          request,
          200,
          this.#reviewComments.get(`${repoKey}#${number}`) ?? [],
        );
      }
      const replyMatch = /^\/comments\/(\d+)\/replies$/.exec(tail);
      if (replyMatch && method === 'POST') {
        const parent = (this.#reviewComments.get(`${repoKey}#${number}`) ?? []).find(
          (item) => item.id === Number(replyMatch[1]),
        );
        if (!parent) return this.#send(response, request, 404, { message: 'Not Found' });
        const id = this.addReviewComment(
          owner,
          name,
          number,
          user.login,
          String((body as { body?: string }).body ?? ''),
          parent.path ?? '',
          parent.line ?? 1,
          parent.id,
        );
        const created = (this.#reviewComments.get(`${repoKey}#${number}`) ?? []).find(
          (item) => item.id === id,
        );
        return this.#send(response, request, 201, created);
      }
    }

    const asked = /^\/pulls\/(\d+)\/requested_reviewers$/.exec(rest);
    if (asked && method === 'POST') {
      const number = Number(asked[1]);
      const { reviewers = [] } = body as { reviewers?: string[] };
      this.updatePull(owner, name, number, {
        requested_reviewers: reviewers.map((login) => ({ login })),
      });
      return this.#send(response, request, 201, this.pull(owner, name, number));
    }

    const issueComments = /^\/issues\/(\d+)\/comments$/.exec(rest);
    if (issueComments) {
      const number = Number(issueComments[1]);
      if (method === 'GET')
        return this.#send(
          response,
          request,
          200,
          this.#issueComments.get(`${repoKey}#${number}`) ?? [],
        );
      if (method === 'POST') {
        const id = this.addIssueComment(
          owner,
          name,
          number,
          user.login,
          String((body as { body?: string }).body ?? ''),
        );
        return this.#send(
          response,
          request,
          201,
          (this.#issueComments.get(`${repoKey}#${number}`) ?? []).find((item) => item.id === id),
        );
      }
    }

    const commit = /^\/commits\/([^/]+)\/(check-runs|status)$/.exec(rest);
    if (commit && method === 'GET') {
      const sha = decodeURIComponent(commit[1] ?? '');
      if (commit[2] === 'check-runs') {
        const runs = (this.#checks.get(`${repoKey}@${sha}`) ?? []).map(
          ({ log: _log, ...run }) => run,
        );
        return this.#send(response, request, 200, { total_count: runs.length, check_runs: runs });
      }
      const statuses = this.#statuses.get(`${repoKey}@${sha}`) ?? [];
      return this.#send(response, request, 200, {
        state: statuses.length === 0 ? 'pending' : statuses[0]?.state,
        statuses,
      });
    }

    const checkRun = /^\/check-runs\/(\d+)$/.exec(rest);
    if (checkRun && method === 'GET') {
      const run = [...this.#checks.values()].flat().find((item) => item.id === Number(checkRun[1]));
      if (!run) return this.#send(response, request, 404, { message: 'Not Found' });
      const { log: _log, ...visible } = run;
      return this.#send(response, request, 200, visible);
    }

    const jobLogs = /^\/actions\/jobs\/(\d+)\/logs$/.exec(rest);
    if (jobLogs && method === 'GET') {
      this.#record(request, path, 302);
      response.writeHead(302, { Location: `${this.url}/logs/${jobLogs[1]}` });
      response.end();
      return;
    }

    const ref = /^\/git\/refs\/heads\/(.+)$/.exec(rest);
    if (ref && method === 'DELETE') {
      const branch = decodeURIComponent(ref[1] ?? '');
      this.#deletedBranches.push(branch);
      if (repo.bare) {
        try {
          execFileSync(
            'git',
            ['--git-dir', repo.bare, 'update-ref', '-d', `refs/heads/${branch}`],
            { windowsHide: true, stdio: 'ignore' },
          );
        } catch {
          // Already gone.
        }
      }
      this.#record(request, path, 204);
      response.writeHead(204);
      response.end();
      return;
    }

    return this.#send(response, request, 404, { message: 'Not Found' });
  }

  #graphql(request: IncomingMessage, response: ServerResponse, body: unknown): void {
    const input = body as { query?: string; variables?: { id?: string } };
    if (!input.query?.includes('markPullRequestReadyForReview')) {
      this.#send(response, request, 200, {
        data: null,
        errors: [{ message: 'Unsupported query' }],
      });
      return;
    }
    const pull = [...this.#pulls.values()]
      .flat()
      .find((item) => item.node_id === input.variables?.id);
    if (!pull) {
      this.#send(response, request, 200, {
        data: null,
        errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a node' }],
      });
      return;
    }
    pull.draft = false;
    pull.mergeable_state = 'clean';
    pull.updated_at = now();
    this.#send(response, request, 200, {
      data: { markPullRequestReadyForReview: { pullRequest: { number: pull.number } } },
    });
  }

  #branchSha(repo: FakeRepo, branch: string): string | null {
    if (repo.bare === null) return 'f'.repeat(40);
    try {
      return execFileSync(
        'git',
        ['--git-dir', repo.bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
        {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      ).trim();
    } catch {
      return null;
    }
  }

  /** A push to the branch moves the pull request's head, like on the real service. */
  #refreshHead(repo: FakeRepo, pull: FakePull): void {
    if (repo.bare === null || pull.state !== 'open') return;
    const sha = this.#branchSha(repo, pull.head.ref);
    if (sha !== null && sha !== pull.head.sha) {
      pull.head = { ...pull.head, sha };
      pull.updated_at = now();
    }
  }

  #record(request: IncomingMessage, path: string, status: number): void {
    this.requests.push({
      method: request.method ?? 'GET',
      path,
      authorized: request.headers.authorization !== undefined,
      conditional: request.headers['if-none-match'] !== undefined,
      status,
    });
  }

  #send(
    response: ServerResponse,
    request: IncomingMessage,
    status: number,
    payload: unknown,
    extra: Record<string, string> = {},
  ): void {
    const text = JSON.stringify(payload ?? null);
    const etag = `"${createHash('sha1').update(text).digest('hex')}"`;
    const path = new URL(request.url ?? '/', this.url).pathname;
    if (status === 200 && request.method === 'GET' && request.headers['if-none-match'] === etag) {
      this.#record(request, path, 304);
      response.writeHead(304, { ETag: etag, ...this.#rateHeaders(false) });
      response.end();
      return;
    }
    this.#record(request, path, status);
    response.writeHead(status, {
      'Content-Type': JSON_TYPE,
      ...(status === 200 && request.method === 'GET' ? { ETag: etag } : {}),
      ...this.#rateHeaders(status !== 401),
      ...extra,
    });
    response.end(text);
  }

  #rateHeaders(count: boolean): Record<string, string> {
    if (count && this.#rateRemaining > 0) this.#rateRemaining--;
    return {
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(Math.max(0, this.#rateRemaining)),
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
    };
  }
}

function key(owner: string, name: string): string {
  return `${owner}/${name}`.toLowerCase();
}

function now(): string {
  return new Date().toISOString();
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let text = '';
    request.on('data', (chunk: Buffer) => {
      text += chunk.toString('utf8');
    });
    request.on('end', () => {
      try {
        resolve(text === '' ? null : JSON.parse(text));
      } catch {
        resolve(null);
      }
    });
  });
}
