/**
 * Lines added and removed, the one way they are written everywhere: the interface face, figures of
 * one width, each in its diff color. A side with nothing does not exist: `+10`, never `+10 −0`;
 * with neither, nothing is drawn.
 */
export function Counts({
  added,
  removed,
}: {
  readonly added: number | null;
  readonly removed: number | null;
}) {
  const plus = added ?? 0;
  const minus = removed ?? 0;
  if (plus === 0 && minus === 0) return null;
  return (
    <span className="ship-counts" data-numeric="">
      {plus > 0 && <span className="ship-plus">+{plus}</span>}
      {minus > 0 && <span className="ship-minus">−{minus}</span>}
    </span>
  );
}
