import type { CSSProperties, ReactNode } from 'react';
import { cx } from './cx';

export interface AvatarProps {
  /** Edge in pixels: 20, 24, 32… */
  readonly size?: number;
  readonly src?: string;
  /** Used for the initials when there is no picture, and as the accessible name. */
  readonly name?: string;
  /** Anything drawn instead of a picture or initials (a generated face). */
  readonly children?: ReactNode;
  readonly shape?: 'squircle' | 'circle';
  readonly className?: string;
}

function initials(name: string): string {
  const words = name.trim().split(/ +/);
  const head = words[0]?.[0] ?? '';
  const tail = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (head + tail).toUpperCase();
}

/** A slot for a face: a picture, initials, or whatever is passed as children. */
export function Avatar({
  size = 24,
  src,
  name,
  children,
  shape = 'squircle',
  className,
}: AvatarProps) {
  return (
    <span
      className={cx('ui-avatar', className)}
      data-shape={shape}
      {...(name === undefined ? {} : { role: 'img', 'aria-label': name })}
      style={{ '--avatar': `${size}px` } as CSSProperties}
    >
      {children ??
        (src !== undefined ? (
          <img src={src} alt="" draggable={false} />
        ) : name ? (
          initials(name)
        ) : null)}
    </span>
  );
}
