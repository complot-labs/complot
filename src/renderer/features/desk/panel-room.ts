/** The side panel beside the terminals, against the room there is for both. */
export const DESK_PANEL = {
  /** Never narrower than this: the least a panel is anywhere. */
  min: 340,
  /** What it leaves to the terminals. */
  keep: 380,
  /** Its share of the room until the person sizes it. */
  share: 0.38,
  /** Over the terminals, its share, and the least of them worth seeing beside it. */
  sheetShare: 0.6,
  sheetKeep: 120,
} as const;

/** Whether the two stand side by side; under this the panel stands over the terminals. */
export const panelFits = (space: number): boolean => space >= DESK_PANEL.min + DESK_PANEL.keep;

/** How wide the panel is in this room. `chosen`: the person's own width; 0: none. */
export function deskPanelWidth(space: number, chosen: number): number {
  if (!panelFits(space)) {
    const sheet = Math.max(DESK_PANEL.min, Math.round(space * DESK_PANEL.sheetShare));
    return space - sheet < DESK_PANEL.sheetKeep ? space : sheet;
  }
  const most = space - DESK_PANEL.keep;
  const wished = chosen === 0 ? Math.round(space * DESK_PANEL.share) : chosen;
  return Math.min(most, Math.max(DESK_PANEL.min, wished));
}
