import { randomBytes } from 'node:crypto';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deskPanelId, PHONE_TAB } from '../../shared/desk';
import { DOCK_LIMITS, type DockLayout, parseLayout } from '../../shared/dock';
import { RpcError } from '../../shared/rpc/errors';
import type { PanelDevice, PanelPage } from '../browser/service';
import * as v from '../files/validate';
import { defineDomain } from '../kernel/domain';
import { dockMigrations, History, Layouts } from './store';

const PNG_PREFIX = 'data:image/png;base64,';
/** The kinds of tab that hold pages. */
const PAGED = ['browser', 'device'];
/** Captured pictures older than this are removed when the host starts. */
const CAPTURE_LIFE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The dock domain: what each thread's side panel looked like, the pages
 * visited in its browser, and the pictures captured for a message. Nothing
 * here starts a shell or a page; it only remembers.
 */
export default defineDomain('dock', {
  migrations: dockMigrations,
  setup(ctx) {
    const layouts = new Layouts(ctx.db);
    const history = new History(ctx.db);
    const captures = join(ctx.dataDir, 'captures');
    let stopped = false;

    const browser = ctx.service('browser');

    // A removed thread takes its panel with it: its shells end and its pages close.
    const sessions = ctx.service('sessions');
    const terminal = ctx.service('terminal');
    const release = async (threadId: string): Promise<void> => {
      const layout = layouts.get(threadId);
      layouts.remove(threadId);
      for (const info of terminal.list(threadId)) {
        await terminal.close(info.id).catch(() => undefined);
      }
      for (const tab of layout?.tabs ?? []) {
        // The browser's pages and the pages of the phones, a Device tab's or those among terminals.
        if (![...PAGED, PHONE_TAB].includes(tab.kind)) continue;
        for (const tabId of [tab.state.tabId, tab.state.secondTabId]) {
          if (typeof tabId === 'string') await browser.close(tabId);
        }
      }
    };
    const offSessions = sessions.subscribe((event) => {
      if (event.type !== 'threadRemoved') return;
      void release(event.threadId).catch((error: unknown) => {
        ctx.log.warn('dock: a removed thread left something behind', { error: String(error) });
      });
    });
    // So does a removed project with the panel beside its terminals.
    const offProjects = ctx.service('projects').onRemoved((id) => {
      void release(deskPanelId(id)).catch((error: unknown) => {
        ctx.log.warn('dock: a removed project left something behind', { error: String(error) });
      });
    });

    // The person's browser: a page that finished loading is a visit.
    const lastUrl = new Map<string, string>();
    const offBrowser = browser.subscribe((event) => {
      if (event.profile !== 'person') return;
      const tab = event.tab;
      if (tab === null) {
        lastUrl.delete(event.tabId);
        return;
      }
      if (tab.loading || tab.error !== null || tab.crashed || !/^https?:\/\//i.test(tab.url)) {
        return;
      }
      if (lastUrl.get(tab.id) === tab.url) history.retitle(tab.url, tab.title);
      else {
        lastUrl.set(tab.id, tab.url);
        history.visit(tab.url, tab.title);
      }
    });

    // What a Code thread's agent may look at: the pages of that thread's own side panel.
    const offPanel = browser.setPanelPages?.((threadId) => panelPages(layouts.get(threadId)));

    void prune(captures).catch(() => undefined);

    ctx.onShutdown(() => {
      stopped = true;
      offSessions();
      offProjects();
      offBrowser();
      offPanel?.();
    });

    const threadOf = (params: unknown): string =>
      v.nonEmpty(v.record(params).threadId, 'threadId', 200);

    return {
      layout: (params) => layouts.get(threadOf(params)),
      saveLayout: (params) => {
        const layout = parseLayout(v.record(params).layout);
        if (layout === null) throw new RpcError('invalid_params', 'layout is not a panel layout');
        layouts.set(threadOf(params), layout);
      },
      history: (params) => {
        const p = v.record(params);
        return history.search(v.str(p.query, 'query', 500), v.optInt(p.limit, 'limit', 1, 50) ?? 8);
      },
      clearHistory: () => history.clear(),
      storeCapture: async (params) => {
        const p = v.record(params);
        const dataUrl = v.str(p.dataUrl, 'dataUrl', Math.ceil(DOCK_LIMITS.capture * 1.4));
        const name = v
          .nonEmpty(p.name, 'name', 120)
          .replace(/[^\p{L}\p{N} ._-]/gu, '')
          .trim();
        if (!dataUrl.startsWith(PNG_PREFIX)) {
          throw new RpcError('invalid_params', 'dataUrl must be a PNG data URL');
        }
        const bytes = Buffer.from(dataUrl.slice(PNG_PREFIX.length), 'base64');
        if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) {
          throw new RpcError('invalid_params', 'dataUrl does not hold a PNG');
        }
        if (bytes.length > DOCK_LIMITS.capture) {
          throw new RpcError('dock.capture_too_large', 'The picture is too large to keep');
        }
        if (stopped) throw new RpcError('internal', 'The host is stopping');
        await mkdir(captures, { recursive: true });
        const label = name === '' ? 'capture' : name.replace(/\.png$/i, '');
        const file = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}.png`;
        const path = join(captures, file);
        await writeFile(path, bytes, { flag: 'wx' });
        return { path, name: `${label}.png` };
      },
    };
  },
});

/**
 * What a side panel holds to look at, in its order: its browser tabs that hold a page, and the
 * phones of its Device tab (`device`, then `device-2`), each with its state as the panel keeps it.
 */
export function panelPages(layout: DockLayout | null | undefined): PanelPage[] {
  const pages: PanelPage[] = [];
  let devices = 0;
  for (const tab of layout?.tabs ?? []) {
    const shown = layout?.activeId === tab.id;
    if (tab.kind === 'device') {
      for (const device of devicesOf(tab.id, tab.state)) {
        devices += 1;
        pages.push({
          tabId: devices === 1 ? 'device' : `device-${devices}`,
          kind: 'device',
          shown,
          device,
        });
      }
      continue;
    }
    if (tab.kind !== 'browser') continue;
    const tabId = tab.state.tabId;
    if (typeof tabId !== 'string' || tabId === '') continue;
    pages.push({ tabId, kind: 'page', shown });
  }
  return pages;
}

/** The phones of a Device tab's saved state, read as the tab reads it (`features/dock/device/sources.ts`). */
function devicesOf(dockTabId: string, state: Readonly<Record<string, unknown>>): PanelDevice[] {
  const text = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' && value.length <= 200 ? value : null;
  const second = text(state.secondModel);
  const first: PanelDevice = {
    dockTabId,
    model: text(state.model) ?? '',
    orientation: state.orientation === 'landscape' ? 'landscape' : 'portrait',
    pageTabId: text(state.tabId),
    sessionId: text(state.sessionId),
  };
  return second === null
    ? [first]
    : [
        { ...first, two: true },
        { ...first, two: true, model: second, pageTabId: text(state.secondTabId) },
      ];
}

async function prune(folder: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return;
  }
  const cutoff = Date.now() - CAPTURE_LIFE_MS;
  for (const name of names) {
    if (!name.endsWith('.png')) continue;
    const path = join(folder, name);
    try {
      if ((await stat(path)).mtimeMs < cutoff) await unlink(path);
    } catch {
      // gone already, or in use: the next start tries again
    }
  }
}
