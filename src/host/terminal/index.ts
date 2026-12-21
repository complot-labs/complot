import { isAbsolute } from 'node:path';
import { RpcError } from '../../shared/rpc/errors';
import { TERMINAL_ENV_NAMES } from '../../shared/terminal';
import * as v from '../files/validate';
import { defineDomain } from '../kernel/domain';
import { TerminalService } from './service';

const MAX_WRITE = 1024 * 1024;
const MAX_ID = 100;

/** A terminal's own variables: known names only, each an absolute folder path. */
function envOf(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  const out: Record<string, string> = {};
  for (const [name, path] of Object.entries(v.record(value))) {
    if (!TERMINAL_ENV_NAMES.includes(name)) {
      throw new RpcError('invalid_params', `env: ${name} is not a variable a terminal is given`);
    }
    const folder = v.pathText(path, `env.${name}`);
    if (!isAbsolute(folder))
      throw new RpcError('invalid_params', `env.${name} must be an absolute path`);
    out[name] = folder;
  }
  return out;
}

export default defineDomain('terminal', {
  setup(ctx) {
    const projects = ctx.service('projects');
    const service = new TerminalService({
      dataDir: ctx.dataDir,
      log: ctx.log,
      busy: ctx.busy,
      emit: (event, payload) => ctx.emit(event, payload),
      settings: {
        shell: () => ctx.settings.get('terminal.shell'),
        shellArgs: () => ctx.settings.get('terminal.shellArgs'),
        env: () => ctx.settings.get('terminal.env'),
        scrollback: () => ctx.settings.get('terminal.scrollback'),
      },
      projectScripts: async (root) => {
        try {
          const project = await projects.byFolder(root);
          return project === null ? null : (project.settings.runScripts ?? project.detectedScripts);
        } catch {
          return null;
        }
      },
    });
    ctx.provide('terminal', service);
    const offSettings = ctx.settings.subscribe((change) => {
      if (change.key === 'terminal.scrollback') service.setScrollback(change.value);
    });
    ctx.onShutdown(async () => {
      offSettings();
      await service.stop();
    });
    // A crashed earlier host may have left shells running: end them, off the startup path.
    const cleanup = setTimeout(() => void service.cleanLeftovers(), 1500);
    ctx.onShutdown(() => clearTimeout(cleanup));

    const id = (params: unknown): string => v.nonEmpty(v.record(params).id, 'id', MAX_ID);
    const size = (p: Record<string, unknown>) => ({
      cols: v.optInt(p.cols, 'cols', 2, 1000),
      rows: v.optInt(p.rows, 'rows', 1, 500),
    });

    return {
      shells: () => service.shells(),
      create: (params) => {
        const p = v.record(params);
        return service.create({
          cwd: p.cwd === undefined ? undefined : v.pathText(p.cwd, 'cwd'),
          shellId: v.optStr(p.shellId, 'shellId', 200),
          ...size(p),
          command: v.optStr(p.command, 'command', 8000),
          title: v.optStr(p.title, 'title', 200),
          owner: v.optStr(p.owner, 'owner', 200),
          env: envOf(p.env),
        });
      },
      list: (params) => service.list(v.optStr(v.record(params ?? {}).owner, 'owner', 200)),
      attach: (params, peer) => service.attach(id(params), peer.id),
      detach: (params, peer) => service.detach(id(params), peer.id),
      write: (params) => service.write(id(params), v.str(v.record(params).data, 'data', MAX_WRITE)),
      resize: (params) => {
        const p = v.record(params);
        return service.resize(
          id(params),
          v.int(p.cols, 'cols', 2, 1000),
          v.int(p.rows, 'rows', 1, 500),
        );
      },
      ack: (params, peer) =>
        service.ack(
          id(params),
          peer.id,
          v.int(v.record(params).seq, 'seq', 0, Number.MAX_SAFE_INTEGER),
        ),
      rename: (params) => service.rename(id(params), v.str(v.record(params).title, 'title', 200)),
      clear: (params) => service.clear(id(params)),
      kill: (params) => service.kill(id(params)),
      close: (params) => service.close(id(params)),
      scripts: (params) => service.scripts(v.pathText(v.record(params).root, 'root')),
      runScript: (params) => {
        const p = v.record(params);
        return service.runScript({
          root: v.pathText(p.root, 'root'),
          name: v.nonEmpty(p.name, 'name', 200),
          owner: v.optStr(p.owner, 'owner', 200),
          env: envOf(p.env),
          ...size(p),
        });
      },
    };
  },
});
