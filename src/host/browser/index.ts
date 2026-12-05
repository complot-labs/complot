import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../../node/log';
import {
  type BrowserTab,
  type HistoryAction,
  normalizeAddress,
  type ProfileId,
  parseProfile,
  type SiteRuleKind,
  webOrigin,
} from '../../shared/browser';
import { RpcError } from '../../shared/rpc/errors';
import { defineDomain } from '../kernel/domain';
import type { SessionsEvent } from '../sessions/engine/service';
import type {
  ApprovalDecision,
  ApprovalHandler,
  ApprovalRequest,
  ToolsService,
} from '../tools/types';
import { BrowserCore } from './core';
import { connectEngine } from './engine-link';
import { browserMigrations, SiteRules } from './sites';
import { browserStrings } from './strings';
import { BrowserTools } from './toolset';

/** Zoom steps a person moves through with in / out. */
const ZOOM_STEPS = [0.3, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const HISTORY: readonly HistoryAction[] = ['back', 'forward', 'reload', 'reloadHard', 'stop'];

/**
 * The browser domain: tabs as the interface sees them, take over and hand
 * back, site rules, and the `browser` toolset on the tool hub. The pages
 * themselves live in main (`src/main/browser/`); this domain drives them.
 */
export default defineDomain('browser', {
  migrations: browserMigrations,
  setup(ctx) {
    const sites = new SiteRules(ctx.db);
    const core = new BrowserCore({
      engine: connectEngine(),
      sites,
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
    });
    const strings = () => browserStrings[ctx.settings.get('general.language')];
    const browserTools = new BrowserTools({ core, sites, log: ctx.log, strings });
    const tools = ctx.service('tools');
    const sessions = ctx.service('sessions');
    const offToolset = tools.register(browserTools.definition());

    // Code threads: the browser toolset in the person's browser, approvals asked in the thread.
    const askInThread =
      (threadId: string): ApprovalHandler =>
      async (request, signal) => {
        const s = strings();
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
              ...(request.origin === null
                ? []
                : [{ id: 'allowForSite', label: s.allowForSite, role: 'allowAlways' as const }]),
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
    const offContributor = sessions.addContributor(async (thread) => {
      if (!core.available || thread.scope.kind === 'agent') return null;
      if (!ctx.settings.get('browser.codeTools')) return null;
      const grant = await tools.grant({
        sessionKey: `thread:${thread.id}`,
        toolsets: ['browser'],
        label: thread.title,
        threadId: thread.id,
        options: { browser: { profile: 'person', mode: ctx.settings.get('browser.codeMode') } },
        requestApproval: askInThread(thread.id),
      });
      return { toolServers: grant.servers };
    });
    const offSessions = sessions.subscribe((event: SessionsEvent) => {
      if (event.type === 'threadRemoved') tools.revoke(`thread:${event.threadId}`);
    });

    if (core.available) void grantTestHook(tools, ctx.log);

    ctx.onShutdown(() => {
      offContributor();
      offSessions();
      offToolset();
      core.stop();
    });

    const tabOf = (params: unknown): string => {
      const tabId = record(params).tabId;
      if (typeof tabId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(tabId)) {
        throw new RpcError('invalid_params', 'tabId must be a tab id');
      }
      return tabId;
    };
    const profileOf = (value: unknown): ProfileId => {
      const profile = parseProfile(value);
      if (profile === null)
        throw new RpcError('invalid_params', 'profile must be "person" or "agent:<id>"');
      return profile;
    };
    const addressOf = (value: unknown): string => {
      const url = typeof value === 'string' ? normalizeAddress(value) : null;
      if (url === null)
        throw new RpcError('browser.bad_address', 'Only http and https addresses open here');
      return url;
    };
    const known = (tabId: string): BrowserTab => {
      const tab = core.get(tabId);
      if (tab === null) throw new RpcError('browser.no_tab', `No tab ${tabId}`);
      return tab;
    };

    return {
      tabs: (params) => {
        const profile = record(params).profile ?? null;
        return core.list(profile === null ? null : profileOf(profile));
      },
      tab: (params) => core.get(tabOf(params)),
      open: async (params) => {
        const p = record(params);
        const profile = profileOf(p.profile);
        const url = p.url === null || p.url === undefined ? null : addressOf(p.url);
        const tab = await core.open(profile, url, 'person');
        return core.get(tab.id) ?? known(tab.id);
      },
      close: async (params) => {
        await core.call('close', { tabId: tabOf(params) });
      },
      navigate: async (params) => {
        const tabId = tabOf(params);
        known(tabId);
        await core.call('navigate', { tabId, url: addressOf(record(params).url) });
      },
      go: async (params) => {
        const tabId = tabOf(params);
        const action = record(params).action;
        if (!HISTORY.includes(action as HistoryAction)) {
          throw new RpcError('invalid_params', `action must be one of ${HISTORY.join(', ')}`);
        }
        await core.call('go', { tabId, action: action as HistoryAction });
      },
      zoom: async (params) => {
        const tabId = tabOf(params);
        const level = record(params).level;
        const current = known(tabId).zoom;
        let factor = 1;
        if (level === 'in') factor = ZOOM_STEPS.find((step) => step > current + 0.001) ?? 3;
        else if (level === 'out')
          factor = [...ZOOM_STEPS].reverse().find((step) => step < current - 0.001) ?? 0.3;
        else if (level !== 'reset')
          throw new RpcError('invalid_params', 'level must be in, out or reset');
        return core.call('zoom', { tabId, factor });
      },
      find: async (params) => {
        const p = record(params);
        const tabId = tabOf(params);
        if (typeof p.text !== 'string' || p.text.length > 1000) {
          throw new RpcError('invalid_params', 'text must be a string');
        }
        await core.call('find', {
          tabId,
          text: p.text,
          forward: p.forward !== false,
          next: p.next === true,
        });
      },
      stopFind: async (params) => {
        await core.call('stopFind', { tabId: tabOf(params) });
      },
      devtools: async (params) => {
        await core.call('devtools', { tabId: tabOf(params) });
      },
      takeOver: (params) => core.takeOver(tabOf(params)),
      handBack: (params) => {
        const note = record(params).note ?? null;
        if (note !== null && (typeof note !== 'string' || note.length > 2000)) {
          throw new RpcError('invalid_params', 'note must be a short string or null');
        }
        return core.handBack(tabOf(params), note);
      },
      dismissRequest: (params) => core.dismissRequest(tabOf(params)),
      siteRules: (params) => sites.list(profileOf(record(params).profile)),
      setSiteRule: async (params) => {
        const p = record(params);
        const profile = profileOf(p.profile);
        const origin = typeof p.origin === 'string' ? webOrigin(p.origin) : null;
        if (origin === null || origin !== p.origin) {
          throw new RpcError(
            'invalid_params',
            'origin must be a web origin like https://example.com',
          );
        }
        const rule = p.rule ?? null;
        if (rule !== null && rule !== 'allow' && rule !== 'deny') {
          throw new RpcError('invalid_params', 'rule must be allow, deny or null');
        }
        sites.set(profile, origin, rule as SiteRuleKind | null);
        if (core.available) await core.pushRules(profile);
        return sites.list(profile);
      },
      memory: () => (core.available ? core.call('metrics', undefined) : Promise.resolve([])),
    };
  },
});

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RpcError('invalid_params', 'Expected an object');
  }
  return value as Record<string, unknown>;
}

interface TestGrant {
  readonly name: string;
  readonly profile: string;
  readonly mode: string;
  readonly approval: ApprovalDecision;
  readonly evaluate?: boolean;
  readonly uploadRoots?: readonly string[];
}

/**
 * Test hook: `COMPLOT_TEST_TOOL_GRANTS` (a JSON list) grants the browser
 * toolset to scripted protocol clients, and `COMPLOT_TEST_TOOL_DIR` is where
 * each grant's address goes (`<name>.json`) and its approval requests are
 * logged (`<name>.approvals.jsonl`, answered with the grant's fixed decision).
 * Main never forwards `COMPLOT_TEST_*` variables to a packaged build.
 */
async function grantTestHook(tools: ToolsService, log: Logger): Promise<void> {
  const raw = process.env.COMPLOT_TEST_TOOL_GRANTS;
  const dir = process.env.COMPLOT_TEST_TOOL_DIR;
  if (raw === undefined || raw === '' || dir === undefined || dir === '') return;
  try {
    const grants = JSON.parse(raw) as TestGrant[];
    for (const spec of grants) {
      if (!/^[a-z0-9-]{1,32}$/.test(spec.name)) throw new Error('bad test grant name');
      const approvals = path.join(dir, `${spec.name}.approvals.jsonl`);
      const requestApproval = async (request: ApprovalRequest): Promise<ApprovalDecision> => {
        appendFileSync(approvals, `${JSON.stringify(request)}\n`);
        return spec.approval;
      };
      const grant = await tools.grant({
        sessionKey: `test:${spec.name}`,
        toolsets: ['browser'],
        label: `Test ${spec.name}`,
        options: {
          browser: {
            profile: spec.profile,
            mode: spec.mode,
            evaluate: spec.evaluate ?? false,
            uploadRoots: spec.uploadRoots ?? [],
          },
        },
        requestApproval,
      });
      const server = grant.servers[0];
      writeFileSync(
        path.join(dir, `${spec.name}.json`),
        JSON.stringify({ url: server?.url, headers: server?.headers }),
      );
    }
    log.info('test tool grants written', { count: grants.length });
  } catch (error) {
    log.error('invalid COMPLOT_TEST_TOOL_GRANTS', { error });
  }
}
