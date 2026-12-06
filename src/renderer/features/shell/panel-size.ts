/** The sizes of the side panel against the card it stands in. */
export const PANEL = {
  /** Never narrower than this. */
  min: 340,
  /** What the panel leaves to the content beside it. */
  keep: 360,
  /** Default share of the card. */
  share: 0.44,
  /** Under this card width the panel overlays the content as a sheet. */
  sheetUnder: 900,
  /** A sheet's share of the card. */
  sheetShare: 0.6,
  /**
   * What a sheet leaves of the content has to be a column a person can still read. Under
   * this the sheet takes the whole card: a strip of a hundred pixels is neither.
   */
  sheetKeep: 200,
} as const;

/** How wide the panel stands as a sheet over a card `space` wide. */
export function sheetWidth(space: number): number {
  const wide = Math.min(space, Math.max(PANEL.min, Math.round(space * PANEL.sheetShare)));
  return space - wide < PANEL.sheetKeep ? space : wide;
}
