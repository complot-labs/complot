import { type FormEvent, useEffect, useState } from 'react';
import type { BrowserTab, TabMemory } from '../../../shared/browser';
import { host } from '../../lib/host';
import { AgentPreview } from './AgentPreview';
import { BrowserView } from './BrowserView';
import { coverBrowserViews } from './views';

/** The agent the dev page watches: scripted protocol clients drive `agent:demo`. */
const DEV_AGENT = 'demo';

/**
 * `#/dev/browser`: a person's tab, the live preview of a scripted agent's tab,
 * the overlay swap, take over and hand back, and memory per tab. Developer
 * text, no i18n.
 */
export function BrowserDev() {
  const [tabs, setTabs] = useState<readonly BrowserTab[]>([]);
  const [personTab, setPersonTab] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [overlay, setOverlay] = useState(false);
  /** Views as stills without an overlay: what a page capture can show of them. */
  const [still, setStill] = useState(false);
  const [memory, setMemory] = useState<readonly TabMemory[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** The agent tab that acted last: what take over and hand back act on. */
  const [lastActed, setLastActed] = useState<string | null>(null);

  useEffect(() => {
    const refresh = (): void => {
      void host
        .call('browser.tabs', { profile: null })
        .then(setTabs)
        .catch(() => undefined);
    };
    refresh();
    const offChanged = host.on('browser.tabChanged', (tab) => {
      if (tab.profile === `agent:${DEV_AGENT}` && tab.agent !== null) setLastActed(tab.id);
      setTabs((previous) => {
        const index = previous.findIndex((t) => t.id === tab.id);
        if (index < 0) return [...previous, tab];
        const next = [...previous];
        next[index] = tab;
        return next;
      });
    });
    const offClosed = host.on('browser.tabClosed', ({ tabId }) =>
      setTabs((previous) => previous.filter((t) => t.id !== tabId)),
    );
    return () => {
      offChanged();
      offClosed();
    };
  }, []);

  useEffect(() => (overlay || still ? coverBrowserViews() : undefined), [overlay, still]);

  const personTabs = tabs.filter((tab) => tab.profile === 'person');
  const agentTabs = tabs.filter((tab) => tab.profile === `agent:${DEV_AGENT}`);
  const shownPerson = personTab ?? personTabs.at(-1)?.id ?? null;
  const driven =
    agentTabs.find((tab) => tab.request !== null) ??
    agentTabs.find((tab) => tab.held) ??
    agentTabs.find((tab) => tab.id === lastActed) ??
    agentTabs.at(-1) ??
    null;

  const open = (event: FormEvent): void => {
    event.preventDefault();
    setError(null);
    const url = address.trim();
    const call =
      shownPerson === null || url === ''
        ? host.call('browser.open', { profile: 'person', url: url === '' ? null : url })
        : host.call('browser.navigate', { tabId: shownPerson, url }).then(() => null);
    void call
      .then((tab) => {
        if (tab !== null) setPersonTab(tab.id);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  const newTab = (): void => {
    void host
      .call('browser.open', { profile: 'person', url: null })
      .then((tab) => setPersonTab(tab.id))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  const measure = (): void => {
    void host
      .call('browser.memory')
      .then(setMemory)
      .catch(() => undefined);
  };

  const button = 'rounded-md px-8 py-4 text-ui text-ink hairline hover:bg-fill-1';
  return (
    <div className="flex h-full min-h-[640px] flex-col gap-12 p-16">
      <div className="flex flex-wrap items-center gap-8">
        <form onSubmit={open} className="flex min-w-[320px] flex-1 items-center gap-8">
          <input
            aria-label="Address"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="http://127.0.0.1:port/page.html"
            className="min-w-0 flex-1 rounded-md bg-inset px-8 py-4 font-code text-meta text-ink hairline"
          />
          <button type="submit" className={button}>
            Open
          </button>
        </form>
        <button type="button" className={button} onClick={newTab}>
          New tab
        </button>
        <label className="flex items-center gap-4 text-ui text-ink-2">
          <input
            type="checkbox"
            checked={overlay}
            onChange={(event) => setOverlay(event.target.checked)}
          />
          Overlay
        </label>
        <label className="flex items-center gap-4 text-ui text-ink-2">
          <input
            type="checkbox"
            checked={still}
            onChange={(event) => setStill(event.target.checked)}
          />
          Still
        </label>
        <button type="button" className={button} onClick={measure}>
          Memory
        </button>
      </div>
      {error !== null ? <p className="text-meta text-(--bad)">{error}</p> : null}
      <div className="flex flex-wrap gap-4 text-meta text-ink-3">
        {personTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setPersonTab(tab.id)}
            className={`max-w-[200px] truncate rounded-md px-8 py-4 hairline ${
              tab.id === shownPerson ? 'bg-fill-2 text-ink' : ''
            }`}
          >
            {tab.title || tab.url || 'New tab'}
          </button>
        ))}
      </div>
      <div className="relative flex min-h-0 flex-1 gap-12">
        <section className="flex min-w-0 flex-1 flex-col gap-4">
          <h2 className="text-meta text-ink-3">Person</h2>
          <div
            className="flex min-h-0 flex-1 rounded-md bg-inset hairline"
            data-testid="person-pane"
          >
            {shownPerson !== null ? <BrowserView tabId={shownPerson} /> : null}
          </div>
        </section>
        <section className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex items-center gap-8">
            <h2 className="flex-1 truncate text-meta text-ink-3" data-testid="agent-state">
              Agent {DEV_AGENT}
              {driven === null
                ? ''
                : ` · ${driven.title || driven.url}${driven.held ? ' · held by you' : ''}${
                    driven.request !== null ? ` · asks: ${driven.request.reason}` : ''
                  }${driven.agent?.action ? ` · ${driven.agent.action}` : ''}`}
            </h2>
            {driven !== null ? (
              driven.held || driven.request !== null ? (
                <button
                  type="button"
                  className={button}
                  onClick={() =>
                    void host.call('browser.handBack', {
                      tabId: driven.id,
                      note: 'Done from the dev page',
                    })
                  }
                >
                  Hand back
                </button>
              ) : (
                <button
                  type="button"
                  className={button}
                  onClick={() => void host.call('browser.takeOver', { tabId: driven.id })}
                >
                  Take over
                </button>
              )
            ) : null}
          </div>
          <div
            className="flex min-h-0 flex-1 rounded-md bg-inset hairline"
            data-testid="agent-pane"
          >
            <AgentPreview agentId={DEV_AGENT} />
          </div>
        </section>
        {overlay ? (
          <div className="absolute inset-x-[20%] top-[30%] rounded-xl bg-raised p-24 text-center text-ui text-ink shadow-lg hairline">
            An overlay of the app drawn over both views
          </div>
        ) : null}
      </div>
      {memory.length > 0 ? (
        <table className="text-meta text-ink-2" data-testid="memory">
          <tbody>
            {memory.map((m) => (
              <tr key={m.tabId}>
                <td className="pr-12 font-code">{m.tabId}</td>
                <td className="pr-12">{m.profile}</td>
                <td className="pr-12">
                  {m.workingSetMB === null ? 'asleep' : `${m.workingSetMB.toFixed(0)} MB`}
                </td>
                <td>{m.cpuPercent === null ? '' : `${m.cpuPercent.toFixed(1)}% CPU`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
