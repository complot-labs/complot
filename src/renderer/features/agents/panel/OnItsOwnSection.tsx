/**
 * Everything an agent does by itself, in one card: what it does at a time (its routines) and
 * what it does when something happens (its watches), each row a plain line with its state,
 * what happened last and what comes next. One Add asks which of the two first, then only what
 * that one needs.
 */
import { useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { Menu, MenuItem } from '../../../ui/Menu';
import { SettingsCard } from '../../../ui/Settings';
import { Tooltip } from '../../../ui/Tooltip';
import { useRoutines, useScheduler } from '../routines';
import { openSchedule } from '../schedule/store';
import { scheduleStrings } from '../schedule/strings';
import { useAgents } from '../store';
import { agentsStrings } from '../strings';
import { useWatches } from '../watches';
import { RoutineDialog, RoutineRows } from './RoutinesSection';
import { EmptyLine, useWatchMaking, WatchEditor, WatchRows } from './WatchesSection';

type Adding = 'time' | 'event' | null;

export function OnItsOwnSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const routines = useRoutines(agent.id);
  const watches = useWatches(agent.id);
  const scheduler = useScheduler();
  const making = useWatchMaking(agent);
  const [adding, setAdding] = useState<Adding>(null);
  const { detailsFocus } = useAgents();
  // What has ended leaves the list by itself: one closed line opens its history.
  const [endedOpen, setEndedOpen] = useState(false);
  // A watch reads an app, an address or a page: only while the agent may use apps or its browser.
  const watching = agent.tools.apps || agent.tools.browser;
  const endedRoutines = routines.list.filter((routine) => routine.ended != null);
  const endedWatches = watching ? watches.list.filter((watch) => watch.ended !== null) : [];
  const ended = endedRoutines.length + endedWatches.length;
  // A notice named an ended one: its history opens.
  const named = detailsFocus?.subject ?? null;
  if (
    !endedOpen &&
    named !== null &&
    [...endedRoutines, ...endedWatches].some((item) => item.id === named)
  ) {
    setEndedOpen(true);
  }
  const none =
    routines.phase === 'ready' &&
    routines.list.length === endedRoutines.length &&
    (!watching || (watches.phase === 'ready' && watches.list.length === endedWatches.length));
  const open = (what: Exclude<Adding, null>) => (on: boolean) => setAdding(on ? what : null);
  return (
    <SettingsCard label={s.onItsOwn}>
      <div className="ag-detail-block">
        <RoutineRows agent={agent} />
        {watching && (
          // A notice about a watch scrolls here.
          <div data-section="watches">
            <WatchRows agent={agent} />
          </div>
        )}
        {none && !agent.primary && (
          <p className="ag-detail-note" data-empty="on-its-own">
            <EmptyLine text={s.onItsOwnEmpty(agent.name)} />
          </p>
        )}
        {ended > 0 && (
          <div className="ag-ended" data-open={endedOpen ? '' : undefined}>
            <button
              type="button"
              className="ag-ended-toggle"
              data-action="show-ended"
              aria-expanded={endedOpen}
              onClick={() => setEndedOpen(!endedOpen)}
            >
              <Icon name={endedOpen ? 'chevron-down' : 'chevron-right'} size={12} />
              {s.endedCount(ended)}
            </button>
            {endedOpen && (
              <>
                <RoutineRows agent={agent} which="ended" />
                {watching && <WatchRows agent={agent} which="ended" />}
              </>
            )}
          </div>
        )}
        <div className="ag-detail-start ag-routines-start">
          <Menu
            side="bottom"
            align="start"
            trigger={
              <Button size={28} icon="plus" className="ag-slot-action" data-action="add-on-its-own">
                {s.onItsOwnAdd}
              </Button>
            }
          >
            <MenuItem
              leading={<Icon name="alarm-clock" size={14} />}
              onSelect={() => setAdding('time')}
            >
              {s.addAtTime}
            </MenuItem>
            {watching && making.canMake && (
              <MenuItem leading={<Icon name="eye" size={14} />} onSelect={() => setAdding('event')}>
                {s.addWhenHappens}
              </MenuItem>
            )}
          </Menu>
          {/* When they run (while the app is open or in the tray) is said where they are seen. */}
          <Tooltip
            label={scheduler?.catchUp === true ? s.routineNoteCatchUp : s.routineNote}
            side="top"
          >
            <button
              type="button"
              className="ag-link"
              data-action="to-schedule"
              onClick={() => openSchedule()}
            >
              {w.onSchedule}
            </button>
          </Tooltip>
        </div>
        <RoutineDialog
          agent={agent}
          routine={null}
          open={adding === 'time'}
          onOpenChange={open('time')}
        />
        {watching && making.canMake && (
          <WatchEditor
            agent={agent}
            watch={null}
            apps={making.usable}
            canAddress={making.canAddress}
            open={adding === 'event'}
            onOpenChange={open('event')}
          />
        )}
      </div>
    </SettingsCard>
  );
}
