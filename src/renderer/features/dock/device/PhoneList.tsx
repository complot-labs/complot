import { Fragment } from 'react';
import { PHONES } from '../../../../shared/device';
import { MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../../../ui/Menu';

/** The phones there are to draw, in a menu: the iPhones, then the Android phones, a line between. */
export function PhoneList({
  value,
  onPick,
}: {
  readonly value: string;
  readonly onPick: (id: string) => void;
}) {
  return (
    <MenuRadioGroup<string> value={value} onValueChange={onPick}>
      {PHONES.map((model, index) => (
        <Fragment key={model.id}>
          {index > 0 && PHONES[index - 1]?.platform !== model.platform && <MenuSeparator />}
          <MenuRadioItem value={model.id} icon="smartphone">
            {model.name}
          </MenuRadioItem>
        </Fragment>
      ))}
    </MenuRadioGroup>
  );
}
