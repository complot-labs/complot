import { type CSSProperties, useEffect, useRef } from 'react';
import { FaceInstance } from './engine';
import type { FaceState } from './poses';
import '../motif.css';

export interface FaceProps {
  /** Any text: the same seed always gives the same face. */
  readonly seed: string;
  /** The agent's color (any CSS color). Without it the face follows the ink of the theme. */
  readonly color?: string;
  /** Diameter in pixels: 20, 32, 56 and 96 are the designed sizes. */
  readonly size?: number;
  /** The face is the status light of its agent. */
  readonly state?: FaceState;
  /** Accessible name. Without it the face is decoration next to the agent's name. */
  readonly label?: string;
  readonly className?: string;
}

/**
 * An agent's generated face: a being of round dots on a tinted disc. It is
 * still at rest, blinks every few seconds, and changes pose with its state.
 * It reacts to the pointer with a blink and a small lean toward it.
 */
export function Face({ seed, color, size = 32, state = 'idle', label, className }: FaceProps) {
  const host = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const instance = useRef<FaceInstance | null>(null);

  useEffect(() => {
    if (host.current === null || canvas.current === null) return;
    const face = new FaceInstance(host.current, canvas.current);
    instance.current = face;
    return () => {
      face.dispose();
      instance.current = null;
    };
  }, []);

  useEffect(() => {
    instance.current?.configure({ seed, size, state });
  }, [seed, size, state]);

  // The color arrives through CSS; the canvas has to be told to read it again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the color is read from the element's style
  useEffect(() => {
    instance.current?.invalidate();
  }, [color]);

  useEffect(() => {
    const element = host.current;
    if (element === null || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      return;
    }
    const enter = (): void => instance.current?.blink();
    const move = (event: PointerEvent): void => {
      const box = element.getBoundingClientRect();
      instance.current?.look(
        ((event.clientX - box.left) / box.width) * 2 - 1,
        ((event.clientY - box.top) / box.height) * 2 - 1,
      );
    };
    const leave = (): void => instance.current?.look(0, 0);
    element.addEventListener('pointerenter', enter);
    element.addEventListener('pointermove', move, { passive: true });
    element.addEventListener('pointerleave', leave);
    return () => {
      element.removeEventListener('pointerenter', enter);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', leave);
    };
  }, []);

  const style = {
    '--motif-face-size': `${size}px`,
    ...(color === undefined ? {} : { '--motif-face-color': color }),
  } as CSSProperties;
  const naming =
    label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <span
      ref={host}
      className={className === undefined ? 'motif-face' : `motif-face ${className}`}
      data-state={state}
      style={style}
      {...naming}
    >
      <canvas ref={canvas} />
    </span>
  );
}
