/**
 * What the Terminals view puts in the window's bar and at the sidebar's foot. It stands apart
 * from the view so that Code can draw it in the same picture as the view itself; nothing here
 * needs the terminals.
 */
import { useEffect } from 'react';
import { DESK_ALL } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { Breadcrumb } from '../../ui/Breadcrumb';
import { IconButton } from '../../ui/IconButton';
import { useCodeData } from '../code/state';
import { PanelToggle } from '../shell';
import { keepKeys } from '../shell/SidePanelFrame';
import { UsageIndicator } from '../usage';
import { newTerminal, useDeskPlace } from './actions';
import { canEvenOut, evenOut, focusOf } from './grid/model';
import { HiddenControl, useHidden } from './HiddenControl';
import { changeLayout, idOf, useDeskData } from './state';
import { deskStrings } from './strings';

const PRODUCT = 'Complot';

/** Whose terminals are on screen: a project's, or all of them. The empty screen says it itself. */
export function DeskCrumb() {
  const s = useStrings(deskStrings);
  const { projects } = useCodeData();
  const place = useDeskPlace();
  const { layouts } = useDeskData();
  const name =
    place === DESK_ALL ? s.allTerminals : projects.find((project) => project.id === place)?.name;
  useEffect(() => {
    document.title = name === undefined ? PRODUCT : `${name} \u2014 ${PRODUCT}`;
    return () => {
      document.title = PRODUCT;
    };
  }, [name]);
  const hidden = useHidden().length > 0;
  const empty = place === null || ((layouts.get(place)?.pages.length ?? 0) === 0 && !hidden);
  return name === undefined || empty ? null : <Breadcrumb className="desk-crumb" items={[name]} />;
}

/** Even out, a new terminal, and the side panel. */
export function DeskTools() {
  const s = useStrings(deskStrings);
  const place = useDeskPlace();
  const { layouts } = useDeskData();
  const layout = place === null ? undefined : layouts.get(place);
  const hidden = useHidden().length > 0;
  return (
    <>
      <HiddenControl />
      {place !== null && layout !== undefined && canEvenOut(layout) && (
        <IconButton
          icon="layout-grid"
          label={s.evenOut}
          onMouseDown={keepKeys}
          onClick={() => changeLayout(place, (now) => evenOut(now))}
        />
      )}
      {layout !== undefined && (layout.pages.length > 0 || hidden) && (
        <IconButton
          icon="plus"
          label={s.newTerminal}
          shortcut="desk.newTerminal"
          onClick={() => newTerminal()}
        />
      )}
      {place !== null && <PanelToggle />}
    </>
  );
}

/** The usage of the tool with the keys; the most constrained one while a shell has them. */
export function DeskFoot() {
  const place = useDeskPlace();
  const { layouts, terminals } = useDeskData();
  const layout = place === null ? undefined : layouts.get(place);
  const keys = layout === undefined ? null : focusOf(layout);
  const tool = keys === null ? null : (terminals.get(idOf(keys))?.tool ?? null);
  return <UsageIndicator {...(tool === null ? {} : { providerId: tool })} />;
}
