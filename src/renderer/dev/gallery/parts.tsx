import type { CSSProperties, ReactNode } from 'react';

/** A gallery page: a title, one line about what it shows, then sections. */
export function Page({
  title,
  lead,
  children,
}: {
  readonly title: string;
  readonly lead: string;
  readonly children: ReactNode;
}) {
  return (
    <article className="flex flex-col gap-40 px-24 pt-24 pb-48 @max-compact:px-16">
      <header className="flex flex-col gap-4">
        <h1 className="text-title">{title}</h1>
        <p className="max-w-column text-ui text-ink-3">{lead}</p>
      </header>
      {children}
    </article>
  );
}

/** A group of specimens under one quiet heading. */
export function Section({
  title,
  note,
  children,
}: {
  readonly title: string;
  readonly note?: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-16">
      <header className="flex flex-wrap items-baseline gap-x-12 gap-y-2 hairline-b pb-8">
        <h2 className="text-ui font-medium text-ink">{title}</h2>
        {note !== undefined && <p className="text-meta text-ink-3">{note}</p>}
      </header>
      {children}
    </section>
  );
}

/** One specimen: a meta label over the thing itself. */
export function Specimen({
  label,
  children,
  column,
  className,
}: {
  readonly label: string;
  readonly children: ReactNode;
  /** Stack the content instead of laying it in a row. */
  readonly column?: boolean;
  readonly className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-8 ${className ?? ''}`}>
      <span className="text-meta text-ink-3">{label}</span>
      <div
        className={
          column
            ? 'flex min-w-0 flex-col items-start gap-8'
            : 'flex min-w-0 flex-wrap items-center gap-12'
        }
      >
        {children}
      </div>
    </div>
  );
}

/** Specimens side by side, wrapping when the stage is narrow. */
export function Grid({
  children,
  min = 240,
}: {
  readonly children: ReactNode;
  /** The narrowest a cell may get, in pixels. */
  readonly min?: number;
}) {
  return (
    <div
      className="grid gap-x-32 gap-y-24"
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))` }}
    >
      {children}
    </div>
  );
}

/** A piece of surface to show something on: `window`, `surface` (the card) or `raised`. */
export function Plate({
  layer = 'window',
  children,
  className,
  style,
}: {
  readonly layer?: 'window' | 'surface' | 'inset';
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  const paint = layer === 'window' ? 'bg-window' : layer === 'inset' ? 'bg-inset' : 'bg-surface';
  return (
    <div className={`rounded-lg hairline ${paint} ${className ?? ''}`} style={style}>
      {children}
    </div>
  );
}

/** A token's name in mono, quiet. */
export function Token({ children }: { readonly children: ReactNode }) {
  return <code className="font-code text-micro text-ink-3">{children}</code>;
}
