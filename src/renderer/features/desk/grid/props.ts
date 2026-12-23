import type { ReactNode, Ref } from 'react';
import type { DeskLayout } from '../../../../shared/desk';
import type { PhoneShape } from './room';

/**
 * The seam between the screen of terminals (`grid/`: where each one stands, how it moves, the
 * pages) and what is in them (`features/desk`: the terminals themselves, their names and menus).
 * The grid knows nothing of tools, projects or the host.
 */

export type DeskZone = 'left' | 'right' | 'top' | 'bottom';

/** What stands in one place of the screen. */
export interface DeskLeaf {
  /** The glyph before the name: a tool's mark, a tab's icon. */
  readonly lead: ReactNode;
  readonly title: string;
  /** Stands in the place of the name while the person writes another one. */
  readonly field?: ReactNode;
  /** The name as a control of its own: what is pressed to choose another (a phone's model). */
  readonly name?: ReactNode;
  /** A quiet word after the name: the project, where several are on screen. */
  readonly place?: string;
  /** At the end of the head, always there: the sign of work, "Needs you", what it serves. */
  readonly state?: ReactNode;
  /** It waits for the person: its edge says so while another one has the keys. */
  readonly needs?: boolean;
  /** Its own acts, in its head where the two of splitting are; those are then in its menu alone. */
  readonly acts?: ReactNode;
  /** The items of its menu that are its own; the grid adds splitting, pages and closing. */
  readonly menu?: ReactNode;
  /**
   * It is a phone: its place takes this shape (`fit.ts`), and what is in it is laid out in its
   * new size as it begins to move, and drawn from the old one to it with the place.
   */
  readonly shape?: PhoneShape;
  /**
   * There may be a page in it: a native view, over all that the window draws. It is told that it
   * moves also while another place passes over it.
   */
  readonly page?: boolean;
  /**
   * What is inside. `active`: it has the keys. `shown`: it is on the page on screen; while false
   * it draws nothing and costs nothing. `settled`: its size is not changing; a terminal takes its
   * new size only then, once.
   */
  readonly body: (state: {
    readonly active: boolean;
    readonly shown: boolean;
    readonly settled: boolean;
  }) => ReactNode;
  /** It can be taken off the screen and go on (`onHide`). */
  readonly hides?: boolean;
  /** False: it cannot be split from or closed here (nothing today). Default true. */
  readonly closable?: boolean;
}

/** Where something let go now would land: beside a leaf, or on a page (one past the last: a new one). */
export type DeskLanding =
  | { readonly leaf: string; readonly zone: DeskZone }
  | { readonly page: number };

/** For something carried into the grid from outside it (a tab of the side panel). */
export interface DeskGridHandle {
  /**
   * It is over this point of the window: draws where it would land, the page marks and `+`
   * included, as for a leaf of the grid's own. Null: nowhere. With nothing open, page 0.
   */
  over(x: number, y: number): DeskLanding | null;
  /** It was let go or taken back: nothing is drawn any more. */
  out(): void;
}

export interface DeskGridProps {
  /** Names the screen; another one is another screen, without a slide between the two. */
  readonly place: string;
  readonly layout: DeskLayout;
  /** Every change the person makes: moved, split, sized, turned, focused. */
  readonly onLayout: (next: DeskLayout) => void;
  /** Null: that leaf is gone, and the grid takes its place away. */
  readonly leaf: (id: string) => DeskLeaf | null;
  /** A new place beside this one was asked for; the caller opens it and changes the layout. */
  readonly onSplit: (id: string, zone: DeskZone) => void;
  readonly onClose: (id: string) => void;
  /** Off the screen, as it is: the caller takes it out of the layout. */
  readonly onHide?: (id: string) => void;
  /** A leaf was let go over something outside the grid that takes it (the side panel). */
  readonly onLeave?: (id: string, over: Element) => boolean;
  readonly handle?: Ref<DeskGridHandle>;
}
