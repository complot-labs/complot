const COLOR_TOKENS = [
  '--bg-window',
  '--bg-surface',
  '--bg-raised',
  '--bg-inset',
  '--fill-1',
  '--fill-2',
  '--fill-3',
  '--line',
  '--text',
  '--text-2',
  '--text-3',
  '--text-4',
  '--accent',
  '--ok',
  '--bad',
  '--warn',
  '--busy',
];

/** Placeholder for the component gallery: the color tokens of the current theme. */
export function Gallery() {
  return (
    <div className="flex flex-col gap-16 p-24">
      <h1 className="text-title font-semibold">Gallery</h1>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-12">
        {COLOR_TOKENS.map((token) => (
          <li key={token} className="flex items-center gap-8 text-meta text-ink-2">
            <span
              className="size-(--control-h) shrink-0 rounded-md hairline"
              style={{ background: `var(${token})` }}
            />
            <code className="font-code">{token}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}
