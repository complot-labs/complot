import type { RepoRef } from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import { parentPortBridge } from '../git/os-bridge';
import { folderPath, idSegment, int, oneOf, record, str, textValue } from '../git/validate';
import { defineDomain } from '../kernel/domain';
import { createCredentialSources } from './credentials';
import { GITHUB_API } from './github';
import { HostingService, hostingMigrations } from './service';

export default defineDomain('hosting', {
  migrations: [...hostingMigrations],
  setup(ctx) {
    const git = ctx.service('git');
    // Test hook (never forwarded to a packaged build): a local fake API server.
    const testApi = process.env.COMPLOT_TEST_GITHUB_API;
    const service = new HostingService({
      db: ctx.db,
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
      settings: {
        mergeMethod: () => ctx.settings.get('hosting.mergeMethod'),
        openAsDraft: () => ctx.settings.get('hosting.openAsDraft'),
        deleteBranchOnMerge: () => ctx.settings.get('hosting.deleteBranchOnMerge'),
      },
      credentials: createCredentialSources({
        gitPath: async () => {
          const found = await git.installation();
          return found.found ? found.path : null;
        },
      }),
      secrets: parentPortBridge(),
      apiUrl: testApi !== undefined && testApi !== '' ? testApi : GITHUB_API,
      inspect: (folder) => git.inspect(folder),
    });
    ctx.provide('hosting', service);
    // Its first look asks for the account's token and the network: once the window shows.
    ctx.afterLaunch(() => service.start());
    ctx.onShutdown(() => service.shutdown());

    return {
      connection: () => service.connection(),
      sources: () => service.sources(),
      connect: (params) => {
        const p = record(params);
        const source = oneOf(p.source, 'source', [
          'computer',
          'browser',
          'gh',
          'git',
          'token',
        ] as const);
        const token = p.token === null || p.token === undefined ? null : str(p.token, 'token', 512);
        return service.connect(source, token);
      },
      cancelConnect: () => service.cancelConnect(),
      disconnect: () => service.disconnect(),
      repository: (params) => service.repository(folderPath(record(params).folder)),
      pullRequestForBranch: (params) => {
        const p = record(params);
        return service.pullRequestForBranch(repo(p.repo), str(p.branch, 'branch', 512));
      },
      pullRequests: (params) => {
        const p = record(params);
        return service.pullRequests(
          repo(p.repo),
          oneOf(p.state, 'state', ['open', 'closed', 'all'] as const, 'open'),
        );
      },
      pullRequest: (params) => {
        const p = record(params);
        return service.pullRequest(repo(p.repo), number(p.number));
      },
      createPullRequest: (params) => {
        const p = record(params);
        return service.createPullRequest({
          repo: repo(p.repo),
          head: str(p.head, 'head', 512),
          base: str(p.base, 'base', 512),
          title: str(p.title, 'title', 1000),
          body: textValue(p.body, 'body', 65_000),
          draft: p.draft === true,
        });
      },
      updatePullRequest: (params) => {
        const p = record(params);
        const opt = (value: unknown, name: string, max: number) =>
          value === null || value === undefined ? null : textValue(value, name, max);
        return service.updatePullRequest(repo(p.repo), number(p.number), {
          title: opt(p.title, 'title', 1000),
          body: opt(p.body, 'body', 65_000),
          base: p.base === null || p.base === undefined ? null : str(p.base, 'base', 512),
        });
      },
      mergePullRequest: (params) => {
        const p = record(params);
        const method =
          p.method === null || p.method === undefined
            ? null
            : oneOf(p.method, 'method', ['squash', 'merge', 'rebase'] as const);
        const expected =
          p.expectedHead === null || p.expectedHead === undefined
            ? null
            : str(p.expectedHead, 'expectedHead', 128);
        return service.mergePullRequest(repo(p.repo), number(p.number), method, expected);
      },
      closePullRequest: (params) => {
        const p = record(params);
        return service.closePullRequest(repo(p.repo), number(p.number));
      },
      markReady: (params) => {
        const p = record(params);
        return service.markReady(repo(p.repo), number(p.number));
      },
      updateBranch: (params) => {
        const p = record(params);
        const expected =
          p.expectedHead === null || p.expectedHead === undefined
            ? null
            : str(p.expectedHead, 'expectedHead', 128);
        return service.updateBranch(repo(p.repo), number(p.number), expected);
      },
      requestReview: (params) => {
        const p = record(params);
        const reviewers = Array.isArray(p.reviewers) ? p.reviewers.slice(0, 15) : [];
        const names = reviewers.map((name) => str(name, 'reviewers', 100));
        if (names.length === 0 || !names.every((name) => NAME.test(name))) {
          throw new RpcError('invalid_params', 'reviewers must be names of accounts');
        }
        return service.requestReview(repo(p.repo), number(p.number), names);
      },
      comment: (params) => {
        const p = record(params);
        return service.comment(repo(p.repo), number(p.number), str(p.body, 'body', 65_000));
      },
      reply: (params) => {
        const p = record(params);
        return service.reply(
          repo(p.repo),
          number(p.number),
          int(p.commentId, 'commentId', 1, Number.MAX_SAFE_INTEGER),
          str(p.body, 'body', 65_000),
        );
      },
      checkLog: (params) => {
        const p = record(params);
        return service.checkLog(repo(p.repo), str(p.checkId, 'checkId', 200));
      },
      link: (params) => {
        const p = record(params);
        return service.link(idSegment(p.threadId, 'threadId'), repo(p.repo), number(p.number));
      },
      unlink: (params) => service.unlink(idSegment(record(params).threadId, 'threadId')),
      links: (params) => {
        const p = record(params);
        return service.links(
          p.threadId === null || p.threadId === undefined
            ? null
            : idSegment(p.threadId, 'threadId'),
        );
      },
      nudge: (params) => service.nudge(idSegment(record(params).threadId, 'threadId')),
    };
  },
});

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

function repo(value: unknown): RepoRef {
  const p = record(value, 'repo');
  if (p.host !== 'github') throw new RpcError('invalid_params', 'repo.host must be github');
  const owner = str(p.owner, 'repo.owner', 100);
  const name = str(p.name, 'repo.name', 100);
  if (!NAME.test(owner) || !NAME.test(name))
    throw new RpcError('invalid_params', 'repo owner and name are not valid');
  return { host: 'github', owner, name };
}

function number(value: unknown): number {
  return int(value, 'number', 1, 1_000_000_000);
}
