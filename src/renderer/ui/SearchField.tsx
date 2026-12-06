import { Input, type InputProps } from './Input';

export type SearchFieldProps = Omit<InputProps, 'size' | 'icon' | 'type'>;

/**
 * The one field that searches, finds or filters: a 28 px capsule with the search glyph 12 px
 * from its start. The sidebar's search, the search of Settings, the find row of a panel and
 * the filter of a list are all this; none sets a size, a glyph or a shape of its own.
 */
export function SearchField(props: SearchFieldProps) {
  return <Input {...props} size={28} icon="search" type="search" />;
}
