import type { ProjectSettings } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import { record, refName, str, strArray } from '../git/validate';
import { defineDomain } from '../kernel/domain';
import { ProjectsService, projectsMigrations } from './service';

export default defineDomain('projects', {
  migrations: [...projectsMigrations],
  setup(ctx) {
    const git = ctx.service('git');
    const service = new ProjectsService({
      db: ctx.db,
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
      inspect: async (folder) => {
        try {
          return await git.inspect(folder, true);
        } catch {
          return null;
        }
      },
    });
    ctx.provide('projects', service);
    // Re-read git facts once the host is up, off the startup path.
    const timer = setTimeout(() => void service.refreshAll(), 2000);
    ctx.onShutdown(() => clearTimeout(timer));

    const id = (params: unknown): string => str(record(params).id, 'id', 64);
    return {
      list: () => service.list(),
      get: (params) => service.get(id(params)),
      add: (params) => {
        const p = record(params);
        const name = p.name === null || p.name === undefined ? null : str(p.name, 'name', 200);
        return service.add(str(p.path, 'path', 1024), name);
      },
      rename: (params) => service.rename(id(params), str(record(params).name, 'name', 200)),
      remove: (params) => service.remove(id(params)),
      reorder: (params) => service.reorder(strArray(record(params).ids, 'ids', 10_000)),
      pin: (params) => {
        const pinned = record(params).pinned;
        if (typeof pinned !== 'boolean')
          throw new RpcError('invalid_params', 'pinned must be a boolean');
        return service.pin(id(params), pinned);
      },
      touch: (params) => service.touch(id(params)),
      refresh: (params) => service.refresh(id(params)),
      updateSettings: (params) =>
        service.updateSettings(id(params), settingsPatch(record(params).settings)),
    };
  },
});

function settingsPatch(value: unknown): Partial<ProjectSettings> {
  const p = record(value, 'settings');
  const patch: { -readonly [K in keyof ProjectSettings]?: ProjectSettings[K] } = {};
  if ('defaultWorkspace' in p) {
    if (p.defaultWorkspace !== 'worktree' && p.defaultWorkspace !== 'root') {
      throw new RpcError('invalid_params', 'defaultWorkspace must be worktree or root');
    }
    patch.defaultWorkspace = p.defaultWorkspace;
  }
  if ('baseBranch' in p)
    patch.baseBranch = p.baseBranch === null ? null : refName(p.baseBranch, 'baseBranch');
  if ('setupScript' in p) {
    if (
      p.setupScript !== null &&
      (typeof p.setupScript !== 'string' || p.setupScript.length > 4000)
    ) {
      throw new RpcError('invalid_params', 'setupScript must be text');
    }
    patch.setupScript =
      p.setupScript === null || p.setupScript.trim() === '' ? null : p.setupScript;
  }
  if ('copyFiles' in p) {
    const patterns = strArray(p.copyFiles, 'copyFiles', 50).map((pattern) => pattern.trim());
    if (
      patterns.some(
        (pattern) =>
          pattern.length > 200 || pattern.includes('..') || /^[A-Za-z]:|^[/]/.test(pattern),
      )
    ) {
      throw new RpcError('invalid_params', 'copyFiles patterns must be relative to the project');
    }
    patch.copyFiles = patterns.filter((pattern) => pattern !== '');
  }
  if ('runScripts' in p) {
    if (p.runScripts === null) patch.runScripts = null;
    else {
      if (!Array.isArray(p.runScripts) || p.runScripts.length > 50) {
        throw new RpcError('invalid_params', 'runScripts must be a list');
      }
      patch.runScripts = p.runScripts.map((item, index) => {
        const script = record(item, `runScripts[${index}]`);
        return {
          name: str(script.name, 'name', 100),
          command: str(script.command, 'command', 2000),
        };
      });
    }
  }
  return patch;
}
