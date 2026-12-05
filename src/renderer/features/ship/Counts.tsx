/**
 * Lines added and removed. A side with nothing does not exist: `+10`, never
 * `+10 −0`; with neither, nothing is drawn.
 */
export function Counts({
  added,
  removed,
  bare = false,
}: {
  readonly added: number | null;
  readonly removed: number | null;
  /** Without the wrapping element, for a parent that lays the numbers out itself. */
  readonly bare?: boolean;
}) {
  const plus = added ?? 0;
  const minus = removed ?? 0;
  if (plus === 0 && minus === 0) return null;
  const numbers = (
    <>
      {plus > 0 && <span className="ship-plus">+{plus}</span>}
      {minus > 0 && <span className="ship-minus">−{minus}</span>}
    </>
  );
  return bare ? numbers : <span className="ship-counts">{numbers}</span>;
}
