/**
 * Settings › Apps: the apps the person connected, then every listed service
 * by group, what most people connect first before the kinds, each one mark and
 * one name with its state; pressing one opens its
 * page in place of the list, with the way back above it. A service connects
 * through its own server with the person's sign-in, a key they paste, or an
 * app they register with it, or in an agent's browser, signed in by the
 * person. Any other tool server is connected by its address, at the end. A
 * search narrows all of it, finds a service by what it does, answers a wanted
 * service that is not offered with why, in one line, and on request looks in
 * the public registry of tool servers for what is not listed.
 */
import { useEffect } from 'react';
import { catalogApp, STARTERS } from '../../../../shared/app-catalog';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { SearchField } from '../../../ui/SearchField';
import { useApps } from '../apps';
import { AnyServer } from './AnyServer';
import { firstOf, startersOf, useColumns } from './columns';
import { EntryCell } from './EntryCard';
import { AddedAppPage, EntryPage } from './EntryPage';
import './catalog.css';
import { KEYWORDS } from './entries/keywords';
import { entryStrings } from './entries/strings';
import {
  asideLine,
  groupLabel,
  matchesWords,
  queryWords,
  searchCatalog,
  setAsideFor,
} from './listing';
import { FoundPage, MoreConnectors } from './MoreConnectors';
import { lineOf, serviceOf } from './parts';
import { appsStrings } from './strings';
import { appsView, closePage, leavePage } from './view';
import { AppRow } from './YourApps';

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

/** At the end of the page's title line: the search. */
export function AppsTools() {
  const s = useStrings(appsStrings);
  const state = useStore(appsView);
  return (
    <SearchField
      fieldClassName="ag-apps-search"
      aria-label={s.search}
      placeholder={s.search}
      // An app's page is not a search: what was typed comes back with the way back.
      value={state.open === null ? state.query : ''}
      onChange={(event) => {
        const query = event.target.value;
        appsView.set((before) => ({
          ...before,
          query,
          show: before.show === 'custom' ? 'all' : before.show,
          open: null,
        }));
      }}
    />
  );
}

/** The way back from a page or a part of the list. */
function Back({ label, onBack }: { readonly label: string; readonly onBack: () => void }) {
  return (
    <button type="button" className="ag-apps-back" onClick={onBack}>
      <Icon name="arrow-left" size={14} />
      {label}
    </button>
  );
}

/** The page: the apps connected, then every listed service by group, then any server. */
export function AppsPage() {
  // A page lasts while Settings › Apps is open: leaving it (closing Settings, another
  // section, a sign-in on an agent's computer) returns it to its list.
  useEffect(() => leavePage, []);
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const language = useLanguage();
  const state = useStore(appsView);
  const apps = useApps();
  const [columns, grid] = useColumns();
  const toAll = () => appsView.set((before) => ({ ...before, show: 'all', open: null }));
  const backLabel =
    state.show !== 'all' && state.show !== 'custom'
      ? groupLabel(state.show, w)
      : state.query.trim() === ''
        ? s.allApps
        : s.results;

  if (state.open !== null) {
    const open = state.open;
    const entry = 'entry' in open ? catalogApp(open.entry) : null;
    const added = 'app' in open ? apps.apps.find((app) => app.id === open.app) : undefined;
    return (
      <div className="ag-apps" data-show="page">
        <Back label={backLabel} onBack={closePage} />
        {entry !== null ? (
          <EntryPage entry={entry} apps={apps.apps} />
        ) : 'found' in open ? (
          <FoundPage found={open.found} />
        ) : added !== undefined ? (
          <AddedAppPage app={added} />
        ) : (
          <p className="ag-apps-empty">{s.noMatch('')}</p>
        )}
      </div>
    );
  }

  if (state.show === 'custom') {
    return (
      <div className="ag-apps" data-show="custom">
        <Back label={s.allApps} onBack={toAll} />
        <div className="ui-settings-card">
          <AnyServer onDone={toAll} />
        </div>
      </div>
    );
  }

  const words = queryWords(state.query);
  const searching = words.length > 0;
  const mine = apps.apps.filter((app) => {
    const service = serviceOf(app);
    return matchesWords(
      words,
      `${app.name} ${lineOf(app, s, w)} ${service === null ? '' : (KEYWORDS[language][service] ?? '')}`,
    );
  });
  // A service shows once: connected, in Your apps, where it stands; else in its group.
  const shownMine = new Set(
    (state.show === 'all' ? mine : []).map(serviceOf).filter((id): id is string => id !== null),
  );
  // The page opens with what most people connect first; those show once, there.
  const starting = state.show === 'all' && !searching;
  const wanted = (starting ? STARTERS : [])
    .filter((id) => !shownMine.has(id))
    .map((id) => catalogApp(id))
    .filter((entry) => entry !== null);
  const starters = wanted.slice(0, startersOf(columns, wanted.length));
  const few = firstOf(columns);
  const first = new Set(starters.map((entry) => entry.id));
  const groups = searchCatalog(state.query, w, language)
    .filter((group) => state.show === 'all' || group.kind === state.show)
    .map((group) => {
      const all = group.entries.filter((entry) => !shownMine.has(entry.id));
      // The count is what "See all" shows, whatever the width puts first on the page.
      return { ...group, total: all.length, entries: all.filter((entry) => !first.has(entry.id)) };
    })
    .filter((group) => group.entries.length > 0);
  const asides = state.show === 'all' ? setAsideFor(state.query) : [];
  const listed = new Set([...shownMine, ...groups.flatMap((g) => g.entries.map((e) => e.id))]);
  const nothing = searching && mine.length === 0 && groups.length === 0 && asides.length === 0;

  return (
    <div className="ag-apps" data-show={state.show}>
      {state.show !== 'all' && <Back label={s.allApps} onBack={toAll} />}
      {nothing && !state.registry && (
        <p className="ag-apps-empty">{s.noMatch(state.query.trim())}</p>
      )}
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
                {mine.map((app) => (
                  <AppRow key={app.id} app={app} />
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
      {asides.length > 0 && (
        <section className="ag-apps-group" data-block="aside" aria-label={s.notOffered}>
          <ul className="ag-asides">
            {asides.map((aside) => (
              <li key={aside.id} className="ag-aside" data-aside={aside.id}>
                <span className="ag-aside-name">{w.asideNot(aside.name)}</span>
                <span className="ag-aside-why">{asideLine(aside, w, language)}</span>
              </li>
            ))}
          </ul>
          {asides.some((aside) => aside.instead.some((id) => !listed.has(id))) && (
            <ul className="ag-cells">
              {[...new Set(asides.flatMap((aside) => aside.instead))]
                .filter((id) => !listed.has(id))
                .map((id) => catalogApp(id))
                .filter((entry) => entry !== null)
                .map((entry) => (
                  <EntryCell key={entry.id} entry={entry} apps={apps.apps} />
                ))}
            </ul>
          )}
        </section>
      )}
      {starters.length > 0 && (
        <section className="ag-apps-group" data-block="starters" aria-label={s.toBegin}>
          <h3 className="ui-settings-label">{s.toBegin}</h3>
          <ul ref={grid} className="ag-cells">
            {starters.map((entry) => (
              <EntryCell key={entry.id} entry={entry} apps={apps.apps} />
            ))}
          </ul>
        </section>
      )}
      {groups.map((group, index) => {
        const shown =
          state.show === 'all' && !searching ? group.entries.slice(0, few) : group.entries;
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
                <span className="ag-kind-count">{group.total}</span>
              </h3>
              {state.show === 'all' && !searching && group.total > shown.length && (
                <Button
                  size={24}
                  variant="quiet"
                  data-action="see-all"
                  onClick={() => appsView.set((before) => ({ ...before, show: group.kind }))}
                >
                  {s.seeAll}
                </Button>
              )}
            </div>
            <ul ref={starters.length === 0 && index === 0 ? grid : undefined} className="ag-cells">
              {shown.map((entry) => (
                <EntryCell key={entry.id} entry={entry} apps={apps.apps} />
              ))}
            </ul>
          </section>
        );
      })}
      {state.show === 'all' && searching && <MoreConnectors query={state.query} />}
      {state.show === 'all' && (
        <button
          type="button"
          className="ag-any"
          data-action="add-custom"
          onClick={() =>
            appsView.set((before) => ({ ...before, query: '', show: 'custom', open: null }))
          }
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
