/**
 * Settings › Apps: the apps the person connected, then every listed service
 * by group, each one icon and one name with its state; what it does and how
 * it connects are one press away, in its card. A service connects through
 * its own server with the person's sign-in or a key they paste, or, when its
 * server lets no app in, in an agent's browser, signed in by the person. Any
 * other tool server is connected by its address, at the end.
 */
import type { AppKind } from '../../../../shared/app-catalog';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { SearchField } from '../../../ui/SearchField';
import { useApps } from '../apps';
import { AnyServer } from './AnyServer';
import { EntryCell } from './EntryCard';
import './catalog.css';
import { entryStrings } from './entries/strings';
import { searchCatalog } from './listing';
import { lineOf } from './parts';
import { appsStrings } from './strings';
import { AccountRow, CustomRow, KeyRow, SiteRow } from './YourApps';

export {
  AppState,
  AppTile,
  accountStateWords,
  failedWords,
  lineOf,
  serviceOf,
  siteStateWords,
  summary,
} from './parts';

// ------------------------------------------------------------------ view

interface AppsView {
  readonly query: string;
  /** `all`, one group's every service, or the form for any server. */
  readonly show: 'all' | 'custom' | AppKind;
}

const view = createStore<AppsView>({ query: '', show: 'all' });

/** At the end of the page's title line: the search. */
export function AppsTools() {
  const s = useStrings(appsStrings);
  const state = useStore(view);
  return (
    <SearchField
      fieldClassName="ag-apps-search"
      aria-label={s.search}
      placeholder={s.search}
      value={state.query}
      onChange={(event) => {
        const query = event.target.value;
        view.set((before) => ({ query, show: before.show === 'custom' ? 'all' : before.show }));
      }}
    />
  );
}

const matches = (query: string, ...texts: string[]): boolean => {
  const q = query.trim().toLowerCase();
  return q === '' || texts.some((text) => text.toLowerCase().includes(q));
};

/** How many of a group show before "See all": two rows of the widest grid. */
const FIRST = 8;

/** The page: the apps connected, then every listed service by group, then any server. */
export function AppsPage() {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const state = useStore(view);
  const apps = useApps();
  const back = () => view.set((before) => ({ ...before, show: 'all' }));

  if (state.show === 'custom') {
    return (
      <div className="ag-apps">
        <button type="button" className="ag-apps-back" onClick={back}>
          <Icon name="arrow-left" size={14} />
          {s.allApps}
        </button>
        <div className="ui-settings-card">
          <AnyServer onDone={back} />
        </div>
      </div>
    );
  }

  const searching = state.query.trim() !== '';
  const mine = apps.apps.filter((app) => matches(state.query, app.name, lineOf(app, s, w)));
  const groups = searchCatalog(state.query, w).filter(
    (group) => state.show === 'all' || group.kind === state.show,
  );
  const nothing = searching && mine.length === 0 && groups.length === 0;

  return (
    <div className="ag-apps" data-show={state.show}>
      {state.show !== 'all' && (
        <button type="button" className="ag-apps-back" onClick={back}>
          <Icon name="arrow-left" size={14} />
          {s.allApps}
        </button>
      )}
      {nothing && <p className="ag-apps-empty">{s.noMatch(state.query.trim())}</p>}
      {state.show === 'all' && (apps.phase === 'error' || mine.length > 0) && (
        <section className="ag-apps-group" data-block="mine" aria-label={s.yourApps}>
          <h3 className="ui-settings-label">{s.yourApps}</h3>
          <div className="ui-settings-card">
            {apps.phase === 'error' && (
              <p className="ag-apps-note" role="alert">
                {apps.error}
              </p>
            )}
            {mine.length > 0 && (
              <ul className="ag-apps-list">
                {mine.map((app) =>
                  app.transport.kind === 'site' ? (
                    <SiteRow key={app.id} app={app} />
                  ) : app.transport.kind === 'account' ? (
                    <AccountRow key={app.id} app={app} />
                  ) : app.transport.kind === 'key' ? (
                    <KeyRow key={app.id} app={app} />
                  ) : (
                    <CustomRow key={app.id} app={app} />
                  ),
                )}
              </ul>
            )}
          </div>
        </section>
      )}
      {groups.map((group) => {
        const shown =
          state.show === 'all' && !searching ? group.entries.slice(0, FIRST) : group.entries;
        return (
          <section
            key={group.kind}
            className="ag-apps-group"
            data-kind={group.kind}
            aria-label={group.label}
          >
            <div className="ag-kind-head">
              <h3 className="ui-settings-label">
                {group.label}
                <span className="ag-kind-count">{group.entries.length}</span>
              </h3>
              {state.show === 'all' && !searching && group.entries.length > FIRST && (
                <Button
                  size={24}
                  variant="quiet"
                  data-action="see-all"
                  onClick={() => view.set((before) => ({ ...before, show: group.kind }))}
                >
                  {s.seeAll}
                </Button>
              )}
            </div>
            <ul className="ag-cells">
              {shown.map((entry) => (
                <EntryCell key={entry.id} entry={entry} apps={apps.apps} />
              ))}
            </ul>
          </section>
        );
      })}
      {state.show === 'all' && (
        <button
          type="button"
          className="ag-any"
          data-action="add-custom"
          onClick={() => view.set({ query: '', show: 'custom' })}
        >
          <span className="ag-tile" data-size={28} aria-hidden="true">
            <Icon name="plus" size={14} />
          </span>
          <span className="ag-app-text">
            <span className="ag-app-name">{w.anyServer}</span>
            <span className="ag-app-where">{w.anyServerLine}</span>
          </span>
        </button>
      )}
    </div>
  );
}
