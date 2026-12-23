import { useCallback } from 'react';
import { DESK_ALL, DESK_LIMITS, deskPanelId, phoneLeaf, readPhoneLeaf } from '../../../shared/desk';
import { phoneById } from '../../../shared/device';
import type { DockTab } from '../../../shared/dock';
import type { Project } from '../../../shared/projects';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { ChevronControl } from '../../ui/ChevronControl';
import { Icon, type IconName } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import { useCodeData } from '../code/state';
import { PhoneList } from '../dock/device/PhoneList';
import { PhonePlace } from '../dock/device/PhonePlace';
import { readPhone } from '../dock/device/sources';
import { deviceStrings } from '../dock/device/strings';
import { loadLayout as loadPanel, useLayouts as usePanels } from '../dock/store';
import { focusLeaf } from './grid/model';
import type { DeskLeaf } from './grid/props';
import {
  addPhone,
  changePhone,
  drawnPhones,
  phoneContext,
  phoneDrawn,
  phoneGone,
  shapeOf,
  standingPhones,
} from './phones';
import { changeLayout } from './state';

/** Its project's panel is on its way: the place is kept until it says which phone this is. */
const NOT_YET: DeskLeaf = {
  lead: <Icon name="smartphone" size={14} />,
  title: '',
  body: () => null,
};

interface Act {
  readonly icon: IconName;
  readonly label: string;
  readonly run: () => void;
}

/** What can be done with a phone on screen: turned, in light or dark, its page read again. */
function useActs(projectId: string, tab: DockTab): readonly Act[] {
  const s = useStrings(deviceStrings);
  const { orientation, appearance, tabId } = readPhone(tab.state);
  const change = (patch: Readonly<Record<string, unknown>>) => () =>
    changePhone(projectId, tab.id, patch);
  const dark = appearance === 'dark';
  return [
    {
      icon: 'rotate-ccw',
      label: s.rotate,
      run: change({ orientation: orientation === 'portrait' ? 'landscape' : 'portrait' }),
    },
    {
      icon: dark ? 'sun' : 'moon',
      label: dark ? s.lightAppearance : s.darkAppearance,
      run: change({ appearance: dark ? 'light' : 'dark' }),
    },
    {
      icon: 'rotate-cw',
      label: s.reload,
      run: () => {
        if (tabId === null) return;
        void host.call('browser.go', { tabId, action: 'reload' }).catch(() => undefined);
      },
    },
  ];
}

interface OfPhone {
  readonly projectId: string;
  readonly tab: DockTab;
}

function PhoneActs({ projectId, tab }: OfPhone) {
  return useActs(projectId, tab).map(({ icon, label, run }) => (
    <IconButton key={icon} size={24} icon={icon} label={label} onClick={run} />
  ));
}

/** `drawn`: it is on screen with its app, so there is something to turn. */
function PhoneItems({
  projectId,
  tab,
  drawn,
  more,
}: OfPhone & { readonly drawn: boolean; readonly more: boolean }) {
  const s = useStrings(deviceStrings);
  const acts = useActs(projectId, tab);
  return (
    <>
      {drawn &&
        acts.map(({ icon, label, run }) => (
          <MenuItem key={icon} icon={icon} onSelect={run}>
            {label}
          </MenuItem>
        ))}
      {more && (
        <MenuItem icon="plus" onSelect={() => void addPhone(projectId)}>
          {s.addPhone}
        </MenuItem>
      )}
    </>
  );
}

/** Which phone it is, and the others it could be. */
function PhoneName({ projectId, tab, more }: OfPhone & { readonly more: boolean }) {
  const s = useStrings(deviceStrings);
  const { model } = readPhone(tab.state);
  return (
    <Menu
      align="start"
      trigger={<ChevronControl size={24} label={phoneById(model).name} data-control="phone" />}
    >
      <PhoneList
        value={model}
        onPick={(id) => {
          if (id !== model) changePhone(projectId, tab.id, { model: id });
        }}
      />
      {more && (
        <>
          <MenuSeparator />
          <MenuItem icon="plus" onSelect={() => void addPhone(projectId)}>
            {s.addPhone}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

/** The leaf of a phone among the terminals of `place`; null for one that is gone. */
export function usePhoneLeaves(place: string | null): (leaf: string) => DeskLeaf | null {
  const panels = usePanels();
  const { projects, ready } = useCodeData();
  const drawn = useStore(drawnPhones);
  return useCallback(
    (leaf) => {
      const parts = readPhoneLeaf(leaf);
      if (parts === null) return null;
      const { projectId, tabId } = parts;
      const project = projects.find((one) => one.id === projectId);
      if (project === undefined) return ready ? null : NOT_YET;
      const panelId = deskPanelId(projectId);
      const panel = panels.get(panelId);
      if (panel === undefined) {
        void loadPanel(panelId);
        return NOT_YET;
      }
      const all = standingPhones(panel);
      const tab = all.find((one) => one.id === tabId);
      if (tab === undefined) return null;
      return describePhone({
        project,
        tab,
        place,
        more: all.length < DESK_LIMITS.phones,
        // Its place takes the shape of the phone that is drawn: another one, or a turn, is drawn
        // once its page has been told.
        drawn: drawn.get(leaf) ?? null,
      });
    },
    [panels, projects, ready, drawn, place],
  );
}

function describePhone({
  project,
  tab,
  place,
  more,
  drawn,
}: {
  readonly project: Project;
  readonly tab: DockTab;
  readonly place: string | null;
  readonly more: boolean;
  readonly drawn: Pick<ReturnType<typeof readPhone>, 'model' | 'orientation'> | null;
}): DeskLeaf {
  const state = readPhone(tab.state);
  const { model, orientation } = drawn ?? state;
  const leaf = phoneLeaf(project.id, tab.id);
  const its = { projectId: project.id, tab };
  return {
    lead: <Icon name="smartphone" size={14} />,
    title: phoneById(state.model).name,
    name: <PhoneName {...its} more={more} />,
    ...(place === DESK_ALL ? { place: project.name } : {}),
    acts: drawn === null ? null : <PhoneActs {...its} />,
    menu:
      drawn === null && !more ? null : <PhoneItems {...its} drawn={drawn !== null} more={more} />,
    shape: shapeOf(model, orientation),
    page: true,
    body: ({ shown }) => (
      <PhonePlace
        tabId={tab.id}
        state={state}
        context={phoneContext(project, tab)}
        remember={(patch) => changePhone(project.id, tab.id, patch)}
        shown={shown}
        onPress={() => {
          if (place !== null) changeLayout(place, (layout) => focusLeaf(layout, leaf));
        }}
        onDrawn={(id, turned) => phoneDrawn(leaf, id, turned)}
        onGone={() => phoneGone(leaf)}
      />
    ),
  };
}
