import './list.css';
import { MAX_TASKS, MAX_TOGETHER } from '../../../../shared/work';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button } from '../../../ui/Button';
import { ChevronControl } from '../../../ui/ChevronControl';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../../../ui/Menu';
import { setListOn, useListOffer } from './store';
import { listStrings } from './strings';

const CHOICES = Array.from({ length: MAX_TOGETHER }, (_, index) => index + 1);

/** How many threads of lists work at the same time. */
export function Together() {
  const s = useStrings(listStrings);
  const together = useSetting('work.together');
  return (
    <Menu
      side="top"
      align="start"
      trigger={<ChevronControl size={24} label={s.together(together)} data-control="together" />}
    >
      <MenuRadioGroup
        value={String(together)}
        onValueChange={(value) => void setSetting('work.together', Number(value))}
      >
        {CHOICES.map((count) => (
          <MenuRadioItem key={count} value={String(count)}>
            {s.together(count)}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}

/**
 * Under the message box, while what is written reads as a list: one thread per task is offered,
 * and once it is taken the row says how many start and how many work at the same time.
 */
export function ListRow() {
  const s = useStrings(listStrings);
  const { count, on } = useListOffer();
  if (count < 2) return null;
  if (!on) {
    return (
      <div className="code-list-row">
        <Button size={24} icon="list-checks" data-control="list" onClick={() => setListOn(true)}>
          {s.offer(count)}
        </Button>
      </div>
    );
  }
  const over = count > MAX_TASKS;
  return (
    <div className="code-list-row" data-on="">
      <span className="code-list-said" data-over={over ? '' : undefined}>
        <Icon name="list-checks" size={14} />
        {over ? s.tooMany(MAX_TASKS) : s.on(count)}
      </span>
      <Together />
      <IconButton
        size={24}
        icon="x"
        label={s.asOne}
        tooltipSide="top"
        onClick={() => setListOn(false)}
      />
    </div>
  );
}
