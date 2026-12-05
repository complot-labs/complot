import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name; also the hover tooltip. */
  readonly label: string;
  readonly children: ReactNode;
}

/** A glyph-only control. The label is its name and its tooltip. */
export function IconButton({ label, children, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`app-no-drag inline-flex size-(--control-h) items-center justify-center rounded-md text-(length:--icon) text-ink-3 hover:bg-fill-1 hover:text-ink ${className ?? ''}`}
      {...rest}
    >
      {children}
    </button>
  );
}
