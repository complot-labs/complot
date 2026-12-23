import { DESK_LIMITS, DESK_TOOLS } from '../../shared/desk';
import { RpcError } from '../../shared/rpc/errors';
import * as v from '../files/validate';
import { defineDomain } from '../kernel/domain';
import { notifyStrings } from '../notify/strings';
import { DeskService } from './service';
import { DeskStore, deskMigrations } from './store';
import { deskStrings } from './strings';

const MAX_ID = 200;
const MAX_COMMAND = 8000;
/** What each installed tool accepts is read this long after the chooser is first asked for. */
const WARM_MS = 8000;
/** The app has opened well once its window has shown for this long. */
const SETTLED_MS = 60_000;
/** Text of one line: nothing in it ends the line, moves the cursor or begins a sequence. */
const PLAIN = /^[^\p{Cc}\u2028\u2029]*$/u;

/** The Terminals view's terminals: which tool, whose project, what they are doing. */
export default defineDomain('desk', {
  migrations: deskMigrations,
  setup(ctx) {
    const service = new DeskService({
      store: new DeskStore(ctx.db),
      dataDir: ctx.dataDir,
      log: ctx.log,
      busy: ctx.busy,
      emit: (event, payload) => ctx.emit(event, payload),
      words: () => {
        const language = ctx.settings.get('general.language');
        return { ...notifyStrings[language], ...deskStrings[language] };
      },
      terminal: ctx.service('terminal'),
      sessions: ctx.service('sessions'),
      code: ctx.service('code'),
      projects: ctx.service('projects'),
      accounts: ctx.service('accounts'),
      git: ctx.service('git'),
      notify: ctx.service('notify'),
      comesBack: () => ctx.settings.get('terminal.resumeOnOpen'),
    });
    ctx.provide('desk', { waits: (id) => service.waits(id) });
    service.start();
    const off = ctx.settings.subscribe((change) => {
      if (change.key === 'terminal.resumeOnOpen') service.settingChanged();
    });
    ctx.onShutdown(() => {
      off();
      service.stop();
    });
    ctx.afterLaunch(() => service.settled(), SETTLED_MS);

    let warmed = false;
    const text = (params: unknown, name: string): string =>
      v.nonEmpty(v.record(params)[name], name, MAX_ID);
    const size = (params: unknown) => {
      const p = v.record(params);
      return {
        cols: v.optInt(p.cols, 'cols', 2, 1000),
        rows: v.optInt(p.rows, 'rows', 1, 500),
      };
    };

    return {
      tools: () => {
        if (!warmed) {
          warmed = true;
          ctx.afterLaunch(() => void service.warm(), WARM_MS);
        }
        return service.tools();
      },
      list: () => service.list(),
      open: (params) => {
        const p = v.record(params);
        return service.open({
          projectId: text(params, 'projectId'),
          tool:
            p.tool === null || p.tool === undefined ? null : v.oneOf(p.tool, 'tool', DESK_TOOLS),
          worktree: v.optBool(p.worktree, 'worktree') ?? false,
          ...(p.beside === undefined ? {} : { beside: text(params, 'beside') }),
          command: v.optStr(p.command, 'command', MAX_COMMAND),
          ...(p.earlier === undefined ? {} : { earlier: text(params, 'earlier') }),
          ...size(params),
        });
      },
      wake: (params) => service.wake(text(params, 'id'), size(params)),
      comeBack: (params) => service.comeBack(text(params, 'id'), size(params)),
      early: (params) => {
        const typed = v.nonEmpty(v.record(params).text, 'text', DESK_LIMITS.early);
        if (!PLAIN.test(typed)) throw new RpcError('invalid_params', 'text must be one plain line');
        service.early(text(params, 'id'), typed);
      },
      earlier: (params) =>
        service.earlier(
          text(params, 'projectId'),
          v.oneOf(v.record(params).tool, 'tool', DESK_TOOLS),
        ),
      rename: (params) =>
        service.rename(text(params, 'id'), v.str(v.record(params).title, 'title', 500)),
      hide: (params) => service.hide(text(params, 'id'), v.bool(v.record(params).hidden, 'hidden')),
      seen: (params) => service.seen(text(params, 'id')),
      close: (params) => service.close(text(params, 'id')),
      closed: (params) => service.closed(text(params, 'projectId')),
      reopen: (params) => service.reopen(text(params, 'id'), size(params)),
      toChat: (params) => service.toChat(text(params, 'id')),
      fromChat: (params) => service.fromChat(text(params, 'threadId')),
      layout: (params) => service.layout(text(params, 'place')),
      saveLayout: (params) => service.saveLayout(text(params, 'place'), v.record(params).layout),
    };
  },
});
