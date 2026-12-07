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

/** A vertical region's content is as wide as the region: a long row truncates, never widens it. */
const FIT_WIDTH = { minWidth: 0 } as const;

/**
 * A region that scrolls. Bars are 8 px, appear on hover or while scrolling,
 * and take no room. Scrolling never chains to what is behind.
 *
 * The children sit in the library's content element, which it watches for
 * size: a list that grows or shrinks redraws the bar at its new length, even
 * when the region itself keeps its size. That element takes the region's own
 * layout (`.ui-scroll-content`), so a region that lays its children out in a
 * column with gaps still does.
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
        <Base.Content className="ui-scroll-content" style={axis === 'y' ? FIT_WIDTH : undefined}>
          {children}
        </Base.Content>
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
