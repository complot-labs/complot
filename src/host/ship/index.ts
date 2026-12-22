import { MERGE_METHODS } from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import { idSegment, int, oneOf, record, str } from '../git/validate';
import type { HostingEvent } from '../hosting/service';
import { defineDomain } from '../kernel/domain';
import type { SessionsEvent } from '../sessions/engine/service';
import type { ApprovalHandler } from '../tools/types';
import { MergeLater } from './merge-later';
import { shipStrings } from './strings';
import { PULL_REQUEST_TOOLSET, pullRequestToolset } from './tools';
import { ShipWatch, shipMigrations } from './watch';

/**
 * The ship domain: thin by design. Committing, pushing and opening a pull
 * request are the git and hosting domains' work; this one follows a thread's
 * pull request afterwards (see `watch.ts`), merges it when its checks pass if
 * the person asked for that (see `merge-later.ts`), and offers the pull request tools
 * to the coding tools of Code threads (see `tools.ts`).
 *
 * It starts after the domains it reads (sessions, git, hosting, tools), so
 * their services are there during its setup.
 */
export default defineDomain('ship', {
  migrations: shipMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const hosting = ctx.service('hosting');
    const git = ctx.service('git');
    const code = ctx.service('code');
    const tools = ctx.service('tools');
    let stopped = false;
    const language = () => ctx.settings.get('general.language');

    const watch = new ShipWatch({
      db: ctx.db,
      log: ctx.log,
      emit: (event, payload) => {
        if (!stopped) ctx.emit(event, payload);
      },
      settings: {
        watch: () => ctx.settings.get('ship.watch'),
        maxWakes: () => ctx.settings.get('ship.maxWakes'),
        archiveOnMerge: () => ctx.settings.get('ship.archiveOnMerge'),
        language,
      },
      sessions: {
        thread: (params) => sessions.thread(params),
        send: (params) => sessions.send(params),
        note: (threadId, notice, replace) => sessions.note(threadId, notice, replace),
        updateThread: (params) => sessions.updateThread(params),
      },
      hosting: {
        link: (threadId, repo, number) => hosting.link(threadId, repo, number),
        unlink: (threadId) => hosting.unlink(threadId),
        links: (threadId) => hosting.links(threadId),
      },
      git: () => ({
        inspect: (folder) => git.inspect(folder),
      }),
      leaveWorktree: (threadId, mergedHead) => code.leaveWorktree(threadId, mergedHead),
    });

    const later = new MergeLater({
      db: ctx.db,
      log: ctx.log.child('merge'),
      emit: (event, payload) => {
        if (!stopped) ctx.emit(event, payload);
      },
      hosting: {
        pullRequest: (repo, number) => hosting.pullRequest(repo, number),
        mergePullRequest: (repo, number, method, expectedHead) =>
          hosting.mergePullRequest(repo, number, method, expectedHead),
        nudge: (threadId) => hosting.nudge(threadId),
      },
      note: (merge, why) => watch.notMerged(merge.threadId, merge.repo, merge.number, why),
    });
    later.start();

    /** A tool's question, asked in the thread as the coding tool's own approvals are. */
    const askInThread =
      (threadId: string): ApprovalHandler =>
      async (request, signal) => {
        const s = shipStrings[language()];
        const answer = await sessions.ask(
          threadId,
          {
            id: '',
            type: 'approval',
            title: request.title,
            detail:
              request.detail === null
                ? null
                : { type: 'generic', input: request.detail, output: null },
            questions: [],
            choices: [
              { id: 'allow', label: s.allow, role: 'allow' },
              { id: 'allowForSite', label: s.allowAlways, role: 'allowAlways' },
              { id: 'deny', label: s.deny, role: 'deny', dismisses: true },
            ],
            state: 'pending',
            answeredWith: null,
          },
          signal,
        );
        return answer.choiceId === 'allow' || answer.choiceId === 'allowForSite'
          ? answer.choiceId
          : 'deny';
      };

    const offs = [
      hosting.subscribe((event: HostingEvent) => {
        if (event.type === 'watch') watch.onNotice(event.payload);
        else if (event.type === 'pullRequestChanged') {
          const { threadId, pullRequest } = event.payload;
          void later.look(threadId, pullRequest);
        }
      }),
      sessions.subscribe((event: SessionsEvent) => {
        watch.onSessions(event);
        if (event.type === 'threadRemoved') {
          later.drop(event.threadId);
          tools.revoke(`ship:${event.threadId}`);
        }
      }),
      tools.register(
        pullRequestToolset({
          hosting: {
            links: (threadId) => hosting.links(threadId),
            link: (threadId, repo, number) => hosting.link(threadId, repo, number),
            pullRequest: (repo, number) => hosting.pullRequest(repo, number),
            reply: (repo, number, commentId, body) => hosting.reply(repo, number, commentId, body),
          },
          git: {
            nextStep: (folder) => git.nextStep(folder),
            ship: (folder, plan, options) => git.ship(folder, plan, options),
          },
          sessions: {
            thread: (params) => sessions.thread(params),
            controls: (params) => sessions.controls(params),
          },
          language,
        }),
      ),
      sessions.addContributor(async (thread) => {
        if (stopped || thread.scope.kind === 'agent') return null;
        if (!ctx.settings.get('ship.pullRequestTools')) return null;
        // Only where a pull request can exist: a folder whose remote is on GitHub.
        const info = await git.inspect(thread.cwd).catch(() => null);
        if (stopped || info === null || info.repo === null) return null;
        const grant = await tools.grant({
          sessionKey: `ship:${thread.id}`,
          toolsets: [PULL_REQUEST_TOOLSET],
          label: thread.title,
          threadId: thread.id,
          requestApproval: askInThread(thread.id),
        });
        return { toolServers: grant.servers };
      }),
    ];

    ctx.onShutdown(() => {
      stopped = true;
      watch.stop();
      later.stop();
      for (const off of offs.splice(0)) off();
    });

    return {
      watchState: (params) => watch.state(idSegment(record(params).threadId, 'threadId')),
      setWatch: (params) => {
        const p = record(params);
        const mode =
          p.mode === null || p.mode === undefined
            ? null
            : oneOf(p.mode, 'mode', ['off', 'notify', 'wake'] as const);
        return watch.setMode(idSegment(p.threadId, 'threadId'), mode);
      },
      typing: (params) => watch.typing(idSegment(record(params).threadId, 'threadId')),
      pendingMerge: (params) => later.of(idSegment(record(params).threadId, 'threadId')),
      mergeWhenPassed: (params) => {
        const p = record(params);
        const threadId = idSegment(p.threadId, 'threadId');
        const wanted = record(p.repo, 'repo');
        const number = int(p.number, 'number', 1, 1_000_000_000);
        // Only the pull request this thread follows: the watch is what says when it can be merged.
        const link = hosting
          .links(threadId)
          .find(
            (item) =>
              item.number === number &&
              item.repo.owner === wanted.owner &&
              item.repo.name === wanted.name,
          );
        if (link === undefined) {
          throw new RpcError('hosting.not_found', 'This thread does not follow that pull request');
        }
        return later.ask({
          threadId,
          repo: link.repo,
          number,
          method: oneOf(p.method, 'method', MERGE_METHODS),
          expectedHead: str(p.expectedHead, 'expectedHead', 128),
        });
      },
      dropPendingMerge: (params) => later.drop(idSegment(record(params).threadId, 'threadId')),
    };
  },
});
