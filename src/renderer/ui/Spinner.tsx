import { useEffect, useRef } from 'react';
import { stepWhileSeen } from '../lib/pacer';
import { MOTION } from '../styles/motion';
import { cx } from './cx';

const SPOKES = Array.from({ length: 12 }, (_, index) => index);

export interface SpinnerProps {
  readonly size?: number;
  readonly className?: string;
  /** Read by assistive technology; omit when a label next to it already says what is loading. */
  readonly label?: string;
}

/**
 * Generic loading only: twelve spokes that turn one step every 100 ms, as
 * held pictures on the window's one pace (not an animation the display would
 * sample at its own rate). It holds still off screen, under reduced motion and
 * while the window is hidden or in the background. The working indicator of a
 * thread is not this.
 */
export function Spinner({ size = 16, className, label }: SpinnerProps) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    return stepWhileSeen(element, MOTION.spinnerFrame, (frame) => {
      element.style.rotate = `${(frame % SPOKES.length) * (360 / SPOKES.length)}deg`;
    });
  }, []);
  return (
    <svg
      ref={ref}
      className={cx('ui-spinner', className)}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      role={label === undefined ? undefined : 'img'}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
    >
      {SPOKES.map((index) => (
        <path
          key={index}
          d="M8 1.75v2.5"
          opacity={0.14 + (0.86 * index) / 11}
          transform={`rotate(${index * 30} 8 8)`}
        />
      ))}
    </svg>
  );
}
