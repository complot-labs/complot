import { type RefObject, useEffect, useState } from 'react';
import type { DeviceSourceId } from '../../../../shared/device';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../../../ui/Menu';
import type { DockTabProps } from '../kinds';
import { deviceStrings } from './strings';

/** Where the screen comes from: the web build in a drawn phone, or an Android device. */
export function SourceMenu({
  source,
  remember,
}: {
  readonly source: DeviceSourceId;
  readonly remember: DockTabProps['remember'];
}) {
  const s = useStrings(deviceStrings);
  const names: Readonly<Record<DeviceSourceId, string>> = { web: s.webView, android: s.android };
  return (
    <Menu
      align="end"
      trigger={
        <IconButton
          label={`${s.source}: ${names[source]}`}
          icon={source === 'web' ? 'globe' : 'smartphone'}
          tooltipSide="top"
        />
      }
    >
      <MenuRadioGroup<DeviceSourceId>
        value={source}
        onValueChange={(id) => remember({ source: id })}
      >
        <MenuRadioItem value="web" icon="globe">
          {s.webView}
        </MenuRadioItem>
        <MenuRadioItem value="android" icon="smartphone">
          {s.android}
        </MenuRadioItem>
      </MenuRadioGroup>
    </Menu>
  );
}

/** A state without a phone: one line, the server's own words when it said something, one action. */
export function Waits({
  line,
  words,
  action,
  icon,
  onPress,
}: {
  readonly line: string;
  readonly words: readonly string[];
  readonly action: string | null;
  readonly icon: 'play' | 'terminal' | 'download' | 'folder-open';
  readonly onPress: (() => unknown) | null;
}) {
  return (
    <EmptyState
      line={line}
      action={
        <div className="dv-state">
          {words.length > 0 && <pre className="dv-words">{words.join('\n')}</pre>}
          {action !== null && onPress !== null && (
            <Button variant="outline" icon={icon} onClick={onPress}>
              {action}
            </Button>
          )}
        </div>
      }
    />
  );
}

/** Measures the box the phone may take (its content box). */
export function useRoom(
  box: RefObject<HTMLElement | null>,
): { width: number; height: number } | null {
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect === undefined) return;
      const width = Math.floor(rect.width);
      const height = Math.floor(rect.height);
      setRoom((previous) =>
        previous !== null && previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [box]);
  return room;
}
