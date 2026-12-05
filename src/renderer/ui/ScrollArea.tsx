import { ScrollArea as Base } from '@base-ui/react/scroll-area';
import type { ReactNode, Ref } from 'react';
import { cx } from './cx';

export interface ScrollAreaProps {
  readonly children: ReactNode;
  /** `y` (default), `x`, or `both`. */
  readonly axis?: 'y' | 'x' | 'both';
  /** Fades the content toward an edge that has more behind it. */
  readonly fade?: boolean;
  /** The scrolling element, for code that needs to read or set the scroll position. */
  readonly viewportRef?: Ref<HTMLDivElement>;
  /** Names the region when it is a landmark worth naming. */
  readonly label?: string;
  readonly className?: string;
  /** Class of the scrolling element (padding usually goes here). */
  readonly viewportClassName?: string;
}

/**
 * A region that scrolls. Bars are 8 px, appear on hover or while scrolling,
 * and take no room. Scrolling never chains to what is behind.
 */
export function ScrollArea({
  children,
  axis = 'y',
  fade,
  viewportRef,
  label,
  className,
  viewportClassName,
}: ScrollAreaProps) {
  return (
    <Base.Root className={cx('ui-scroll', className)}>
      <Base.Viewport
        ref={viewportRef}
        aria-label={label}
        className={cx('ui-scroll-view', viewportClassName)}
        data-fade={fade ? (axis === 'x' ? 'x' : 'y') : undefined}
      >
        {children}
      </Base.Viewport>
      {axis !== 'x' && (
        <Base.Scrollbar orientation="vertical" className="ui-scrollbar">
          <Base.Thumb className="ui-scrollthumb" />
        </Base.Scrollbar>
      )}
      {axis !== 'y' && (
        <Base.Scrollbar orientation="horizontal" className="ui-scrollbar">
          <Base.Thumb className="ui-scrollthumb" />
        </Base.Scrollbar>
      )}
    </Base.Root>
  );
}
