import { join } from 'node:path';
import { RpcError } from '../../shared/rpc/errors';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { MAX_FOLDER_PATHS, MAX_FOLDER_TEXT } from './folders';
import { FilesService } from './service';
import * as v from './validate';

const ENCODINGS = ['utf8', 'utf8bom', 'utf16le', 'utf16be', 'windows1252'] as const;
const MAX_TEXT = 100 * 1024 * 1024;

export default defineDomain('files', {
  setup(ctx) {
    const service = new FilesService({
      log: ctx.log,
      emit: (change) => ctx.emit('changed', change),
      editorSetting: () => ctx.settings.get('files.editor'),
      os: parentPortBridge(),
    });
    ctx.provide('files', service);
    ctx.onShutdown(() => service.stop());

    // Roots: every project's folder, and the worktrees the app creates for threads.
    // Other domains (agents' workspaces…) add theirs through the service.
    const projects = ctx.service('projects');
    service.addRootSource(async () => (await projects.list()).map((project) => project.path));
    service.addRootSource(() => [join(ctx.dataDir, 'worktrees')]);
    // Test hook: extra roots for scripted runs. Main never forwards it to a packaged build.
    const testRoots = process.env.COMPLOT_TEST_FILE_ROOTS;
    if (testRoots !== undefined && testRoots !== '') {
      for (const root of testRoots.split(';'))
        if (root.trim() !== '') service.allowRoot(root.trim());
    }

    const path = (params: unknown, name = 'path'): string =>
      v.pathText(v.record(params)[name], name);

    return {
      roots: () => service.roots(),
      list: (params) => service.list(path(params)),
      stat: (params) => service.stat(path(params)),
      resolve: (params) => {
        const p = v.record(params);
        return service.resolveLink(v.pathText(p.base, 'base'), v.pathText(p.path));
      },
      search: (params) => {
        const p = v.record(params);
        return service.search(
          v.pathText(p.root, 'root'),
          v.str(p.query ?? '', 'query', 500),
          v.optInt(p.limit, 'limit', 1, 500) ?? 50,
          v.optStr(p.token, 'token', 200),
        );
      },
      cancelSearch: (params) =>
        service.cancelSearch(v.nonEmpty(v.record(params).token, 'token', 200)),
      read: (params) =>
        service.read(path(params), v.optBool(v.record(params).force, 'force') ?? false),
      readImage: (params) => service.readImage(path(params)),
      write: (params) => {
        const p = v.record(params);
        const encoding =
          p.encoding === undefined ? 'utf8' : v.oneOf(p.encoding, 'encoding', ENCODINGS);
        const expected = p.expectedMtime;
        if (
          expected !== undefined &&
          (typeof expected !== 'number' || !Number.isFinite(expected))
        ) {
          throw new RpcError('invalid_params', 'expectedMtime must be a number');
        }
        return service.write(path(params), v.str(p.text, 'text', MAX_TEXT), encoding, expected);
      },
      create: (params) =>
        service.create(
          path(params),
          v.oneOf(v.record(params).kind, 'kind', ['file', 'dir'] as const),
        ),
      rename: (params) => service.rename(path(params, 'from'), path(params, 'to')),
      trash: (params) => service.trash(path(params)),
      reveal: (params) => service.reveal(path(params)),
      openDefault: (params) => service.openDefault(path(params)),
      folders: (params) => {
        const p = v.record(params);
        if (!Array.isArray(p.paths) || p.paths.length > MAX_FOLDER_PATHS) {
          throw new RpcError(
            'invalid_params',
            `paths must be a list of at most ${MAX_FOLDER_PATHS}`,
          );
        }
        return service.folders(
          v.pathText(p.base, 'base'),
          p.paths.map((item: unknown) => v.str(item, 'paths', MAX_FOLDER_TEXT)),
        );
      },
      openFolder: (params) => service.openFolder(path(params)),
      editors: () => service.editors(),
      open: (params) => {
        const p = v.record(params);
        return service.openInEditor(
          path(params),
          v.optInt(p.line, 'line', 1, 10_000_000),
          v.optInt(p.column, 'column', 1, 100_000),
          v.optStr(p.editor, 'editor', 200),
        );
      },
      watch: (params) => service.watch(path(params), v.optStr(v.record(params).id, 'id', 200)),
      unwatch: (params) => service.unwatch(v.nonEmpty(v.record(params).id, 'id', 200)),
    };
  },
});
